import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { SERVICE_WORKER_CONSTANTS, SHELL_CACHE } from '../storageNames.js'

const SW_SOURCE = readFileSync(fileURLToPath(new URL('../../sw.js', import.meta.url)), 'utf8')
const ORIGIN = 'https://www.998244353.best'

function normalizeUrl(input) {
  const raw = typeof input === 'string' ? input : input.url
  return new URL(raw, ORIGIN).href
}

/** 极简内存版 Cache / CacheStorage 替身，覆盖 SW 用到的 open/match/put/delete/keys。 */
function createMemoryCaches() {
  const buckets = new Map()

  function makeBucket(name) {
    if (!buckets.has(name)) buckets.set(name, new Map())
    const store = buckets.get(name)
    return {
      async match(req, opts = {}) {
        const key = normalizeUrl(req)
        const entry = store.get(key)
        if (!entry) return undefined
        if (!opts.ignoreVary && entry.headers.get('vary')) {
          // 模拟浏览器在未带 ignoreVary 且请求头不同时未命中
          const vary = entry.headers.get('vary').toLowerCase()
          const reqAccept = typeof req === 'object' && req.headers ? req.headers.get('accept') : null
          if (vary.includes('accept') && reqAccept) return undefined
        }
        return entry.clone()
      },
      async put(req, resp) {
        store.set(normalizeUrl(req), resp.clone())
      },
      async delete(req) {
        return store.delete(normalizeUrl(req))
      },
      async keys() {
        return [...store.keys()].map((url) => new Request(url))
      },
    }
  }

  return {
    buckets,
    async open(name) {
      return makeBucket(name)
    },
    async keys() {
      return [...buckets.keys()]
    },
    async delete(name) {
      return buckets.delete(name)
    },
    async match(req, opts = {}) {
      for (const name of buckets.keys()) {
        const hit = await makeBucket(name).match(req, opts)
        if (hit) return hit
      }
      return undefined
    },
  }
}

function htmlWithAssets(jsUrl, cssUrl) {
  return `<!doctype html><html><head><script type="module" crossorigin src="${jsUrl}"></script><link rel="stylesheet" crossorigin href="${cssUrl}"></head><body><div id="app"></div></body></html>`
}

function createSwHarness({ caches = createMemoryCaches(), fetchImpl }) {
  const listeners = new Map()
  const skipWaiting = vi.fn(async () => {})
  const claim = vi.fn(async () => {})

  const selfObj = {
    location: new URL(`${ORIGIN}/sw.js`),
    skipWaiting,
    clients: { claim },
    addEventListener(type, fn) {
      listeners.set(type, fn)
    },
  }

  const header = Object.entries(SERVICE_WORKER_CONSTANTS)
    .map(([name, value]) => `const ${name} = ${JSON.stringify(value)}`)
    .join('\n')

  const context = vm.createContext({
    self: selfObj,
    caches,
    fetch: fetchImpl,
    URL,
    Request,
    Response,
    Headers,
    Set,
    Promise,
    Error,
  })
  vm.runInContext(`${header}\n${SW_SOURCE}`, context, { filename: 'sw.js' })

  async function dispatchLifecycle(type) {
    const handler = listeners.get(type)
    const pending = []
    handler({ waitUntil: (p) => pending.push(p) })
    await Promise.all(pending)
  }

  async function dispatchFetch(request) {
    const handler = listeners.get('fetch')
    let responsePromise = null
    const pending = []
    handler({
      request,
      respondWith: (p) => {
        responsePromise = p
      },
      waitUntil: (p) => pending.push(p),
    })
    const response = responsePromise ? await responsePromise : undefined
    await Promise.all(pending)
    return response
  }

  return { caches, skipWaiting, claim, dispatchLifecycle, dispatchFetch }
}

describe('Service Worker offline & upgrade safety', () => {
  it('install fetches manifest & shell with no-store, caches canonical /index.html without / duplicate, and serves offline even with Vary', async () => {
    const fetchCalls = []
    const fetchImpl = vi.fn(async (input, init) => {
      const url = typeof input === 'string' ? input : input.url
      const path = new URL(url, ORIGIN).pathname
      fetchCalls.push({ path, cache: init?.cache })
      if (path === '/precache-manifest.json') {
        return new Response(
          JSON.stringify(['/assets/main-v1.js', '/assets/main-v1.css', '/assets/worker-v1.js']),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (path === '/') {
        return new Response(htmlWithAssets('/assets/main-v1.js', '/assets/main-v1.css'), {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
      }
      return new Response(`body:${path}`, {
        status: 200,
        headers: { 'content-type': 'application/javascript', vary: 'Accept' },
      })
    })

    const sw = createSwHarness({ fetchImpl })
    await sw.dispatchLifecycle('install')

    expect(sw.skipWaiting).toHaveBeenCalledTimes(1)
    expect(fetchCalls.find((c) => c.path === '/precache-manifest.json')?.cache).toBe('no-store')
    expect(fetchCalls.find((c) => c.path === '/')?.cache).toBe('no-store')

    const shellStore = sw.caches.buckets.get(SHELL_CACHE)
    expect(shellStore.has(`${ORIGIN}/index.html`)).toBe(true)
    expect(shellStore.has(`${ORIGIN}/`)).toBe(false)
    expect(shellStore.has(`${ORIGIN}/assets/main-v1.js`)).toBe(true)
    expect(shellStore.has(`${ORIGIN}/assets/main-v1.css`)).toBe(true)

    // 断网打开 PWA（请求 `/` 与带 Accept 头的脚本）
    fetchImpl.mockImplementation(async () => {
      throw new TypeError('Failed to fetch')
    })

    const navReq = {
      method: 'GET',
      mode: 'navigate',
      url: `${ORIGIN}/`,
      headers: new Headers(),
    }
    const navResp = await sw.dispatchFetch(navReq)
    expect(navResp.status).toBe(200)
    expect(await navResp.text()).toContain('/assets/main-v1.js')

    const jsReq = new Request(`${ORIGIN}/assets/main-v1.js`, {
      headers: { accept: 'text/javascript,*/*;q=0.1' },
    })
    const jsResp = await sw.dispatchFetch(jsReq)
    expect(jsResp.status).toBe(200)
    expect(await jsResp.text()).toBe('body:/assets/main-v1.js')
  })

  it('ignores legacy stale / key on offline navigation and deletes it on activate', async () => {
    const caches = createMemoryCaches()
    const shell = await caches.open(SHELL_CACHE)
    await shell.put(
      `${ORIGIN}/`,
      new Response(htmlWithAssets('/assets/main-OLD.js', '/assets/main-OLD.css'), {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    )
    await shell.put(
      `${ORIGIN}/index.html`,
      new Response(htmlWithAssets('/assets/main-v2.js', '/assets/main-v2.css'), {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    )

    const fetchImpl = vi.fn(async () => {
      throw new TypeError('offline')
    })
    const sw = createSwHarness({ caches, fetchImpl })

    const navResp = await sw.dispatchFetch({
      method: 'GET',
      mode: 'navigate',
      url: `${ORIGIN}/`,
      headers: new Headers(),
    })
    expect(await navResp.text()).toContain('/assets/main-v2.js')

    await sw.dispatchLifecycle('activate')
    expect(caches.buckets.get(SHELL_CACHE).has(`${ORIGIN}/`)).toBe(false)
    expect(caches.buckets.get(SHELL_CACHE).has(`${ORIGIN}/index.html`)).toBe(true)
  })

  it('aborts install without overwriting v1 shell if a critical v2 asset fails to download', async () => {
    const caches = createMemoryCaches()
    const shell = await caches.open(SHELL_CACHE)
    await shell.put(
      `${ORIGIN}/index.html`,
      new Response(htmlWithAssets('/assets/main-v1.js', '/assets/main-v1.css'), {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    )
    await shell.put(`${ORIGIN}/assets/main-v1.js`, new Response('v1-js', { status: 200 }))
    await shell.put(`${ORIGIN}/assets/main-v1.css`, new Response('v1-css', { status: 200 }))

    const fetchImpl = vi.fn(async (input) => {
      const path = new URL(typeof input === 'string' ? input : input.url, ORIGIN).pathname
      if (path === '/precache-manifest.json') {
        return new Response(JSON.stringify(['/assets/main-v2.js', '/assets/main-v2.css']), {
          status: 200,
        })
      }
      if (path === '/') {
        return new Response(htmlWithAssets('/assets/main-v2.js', '/assets/main-v2.css'), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      }
      if (path === '/assets/main-v2.js') {
        throw new TypeError('network dropped')
      }
      return new Response('v2-css', { status: 200 })
    })

    const sw = createSwHarness({ caches, fetchImpl })
    await expect(sw.dispatchLifecycle('install')).rejects.toThrow()
    expect(sw.skipWaiting).not.toHaveBeenCalled()

    // v1 外壳与脚本完好无损
    const cachedHtml = await (await caches.open(SHELL_CACHE)).match(`${ORIGIN}/index.html`)
    expect(await cachedHtml.text()).toContain('/assets/main-v1.js')
    expect(caches.buckets.get(SHELL_CACHE).has(`${ORIGIN}/assets/main-v1.js`)).toBe(true)
  })

  it('aborts install on CDN skew when shell HTML references assets absent from precache manifest', async () => {
    const fetchImpl = vi.fn(async (input) => {
      const path = new URL(typeof input === 'string' ? input : input.url, ORIGIN).pathname
      if (path === '/precache-manifest.json') {
        return new Response(JSON.stringify(['/assets/main-v2.js', '/assets/main-v2.css']), {
          status: 200,
        })
      }
      if (path === '/') {
        return new Response(htmlWithAssets('/assets/main-v1.js', '/assets/main-v1.css'), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      }
      return new Response('ok', { status: 200 })
    })

    const sw = createSwHarness({ fetchImpl })
    await expect(sw.dispatchLifecycle('install')).rejects.toThrow(/does not match/)
    expect(sw.skipWaiting).not.toHaveBeenCalled()
  })

  it('pruneStaleShellArtifacts never deletes assets referenced by cached /index.html', async () => {
    const caches = createMemoryCaches()
    const shell = await caches.open(SHELL_CACHE)
    await shell.put(
      `${ORIGIN}/index.html`,
      new Response(htmlWithAssets('/assets/main-v1.js', '/assets/main-v1.css'), {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    )
    await shell.put(`${ORIGIN}/assets/main-v1.js`, new Response('v1-js', { status: 200 }))
    await shell.put(`${ORIGIN}/assets/main-v1.css`, new Response('v1-css', { status: 200 }))
    await shell.put(`${ORIGIN}/assets/orphan-v0.js`, new Response('old', { status: 200 }))
    // 上一次 activate 留下的「上一代」记录：v1 自己的清单（不含 orphan-v0）
    await shell.put(
      `${ORIGIN}/__sw-retain-record__.json`,
      new Response(JSON.stringify(['/assets/main-v1.js']), { status: 200 }),
    )

    const fetchImpl = vi.fn(async (input) => {
      const path = new URL(typeof input === 'string' ? input : input.url, ORIGIN).pathname
      if (path === '/retain-manifest.json') {
        return new Response(
          JSON.stringify({ shell: ['/assets/main-v2.js', '/assets/main-v2.css'] }),
          { status: 200 },
        )
      }
      return new Response('', { status: 404 })
    })

    const sw = createSwHarness({ caches, fetchImpl })
    await sw.dispatchLifecycle('activate')

    const store = caches.buckets.get(SHELL_CACHE)
    expect(store.has(`${ORIGIN}/assets/main-v1.js`)).toBe(true)
    expect(store.has(`${ORIGIN}/assets/main-v1.css`)).toBe(true)
    expect(store.has(`${ORIGIN}/assets/orphan-v0.js`)).toBe(false)
  })

  it('keeps exactly one previous generation of assets so open old pages keep their lazy chunks', async () => {
    const caches = createMemoryCaches()
    const shell = await caches.open(SHELL_CACHE)
    const put = (path, body = path) => shell.put(`${ORIGIN}${path}`, new Response(body, { status: 200 }))
    let retainList = []
    const fetchImpl = vi.fn(async (input) => {
      const path = new URL(typeof input === 'string' ? input : input.url, ORIGIN).pathname
      if (path === '/retain-manifest.json') {
        return new Response(JSON.stringify({ shell: retainList }), { status: 200 })
      }
      return new Response('', { status: 404 })
    })
    const sw = createSwHarness({ caches, fetchImpl })
    const store = () => caches.buckets.get(SHELL_CACHE)

    // 旧 SW 升上来（没有记录）：v1 的懒加载 chunk 整体保留
    await put('/assets/main-v1.js')
    await put('/assets/cpp-v1.js')
    await put('/assets/main-v2.js')
    await put('/assets/cpp-v2.js')
    retainList = ['/assets/main-v2.js', '/assets/cpp-v2.js']
    await sw.dispatchLifecycle('activate')
    expect(store().has(`${ORIGIN}/assets/cpp-v1.js`)).toBe(true)

    // 发 v3：v2 作为上一代保留，v1 被回收
    await put('/assets/main-v3.js')
    await put('/assets/cpp-v3.js')
    retainList = ['/assets/main-v3.js', '/assets/cpp-v3.js']
    await sw.dispatchLifecycle('activate')
    expect(store().has(`${ORIGIN}/assets/cpp-v2.js`)).toBe(true)
    expect(store().has(`${ORIGIN}/assets/main-v2.js`)).toBe(true)
    expect(store().has(`${ORIGIN}/assets/cpp-v1.js`)).toBe(false)
    expect(store().has(`${ORIGIN}/assets/main-v1.js`)).toBe(false)

    // 发 v4：v2 被回收，v3 保留
    await put('/assets/main-v4.js')
    retainList = ['/assets/main-v4.js']
    await sw.dispatchLifecycle('activate')
    expect(store().has(`${ORIGIN}/assets/cpp-v3.js`)).toBe(true)
    expect(store().has(`${ORIGIN}/assets/cpp-v2.js`)).toBe(false)
  })

  it('treats /<handle> as shell: never stores it under its own URL and serves /index.html offline', async () => {
    const caches = createMemoryCaches()
    const shell = await caches.open(SHELL_CACHE)
    await shell.put(`${ORIGIN}/assets/main-v1.js`, new Response('v1-js', { status: 200 }))
    await shell.put(`${ORIGIN}/assets/main-v1.css`, new Response('v1-css', { status: 200 }))

    const fetchImpl = vi.fn(async () =>
      new Response(htmlWithAssets('/assets/main-v1.js', '/assets/main-v1.css'), {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    )
    const sw = createSwHarness({ caches, fetchImpl })
    const nav = { method: 'GET', mode: 'navigate', url: `${ORIGIN}/he-jie`, headers: new Headers() }
    await sw.dispatchFetch(nav)
    const store = caches.buckets.get(SHELL_CACHE)
    expect(store.has(`${ORIGIN}/he-jie`)).toBe(false)
    expect(store.has(`${ORIGIN}/index.html`)).toBe(true)

    fetchImpl.mockImplementation(async () => {
      throw new TypeError('offline')
    })
    const offline = await sw.dispatchFetch(nav)
    expect(await offline.text()).toContain('/assets/main-v1.js')
  })

  it('never overwrites the shell with an HTML page that references no /assets/ (error / portal page)', async () => {
    const caches = createMemoryCaches()
    const shell = await caches.open(SHELL_CACHE)
    await shell.put(
      `${ORIGIN}/index.html`,
      new Response(htmlWithAssets('/assets/main-v1.js', '/assets/main-v1.css'), {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    )
    const fetchImpl = vi.fn(async () =>
      new Response('<html><body>Gateway</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    )
    const sw = createSwHarness({ caches, fetchImpl })
    await sw.dispatchFetch({ method: 'GET', mode: 'navigate', url: `${ORIGIN}/`, headers: new Headers() })
    expect(await (await shell.match(`${ORIGIN}/index.html`)).text()).toContain('/assets/main-v1.js')
  })

  it('networkFirstNavigation refuses to overwrite cached /index.html until referenced assets are in cache', async () => {
    const caches = createMemoryCaches()
    const shell = await caches.open(SHELL_CACHE)
    await shell.put(
      `${ORIGIN}/index.html`,
      new Response(htmlWithAssets('/assets/main-v1.js', '/assets/main-v1.css'), {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    )

    const fetchImpl = vi.fn(async () => {
      return new Response(htmlWithAssets('/assets/main-v2.js', '/assets/main-v2.css'), {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    })

    const sw = createSwHarness({ caches, fetchImpl })
    const liveResp = await sw.dispatchFetch({
      method: 'GET',
      mode: 'navigate',
      url: `${ORIGIN}/`,
      headers: new Headers(),
    })
    // 在线仍立刻返回新版页面
    expect(await liveResp.text()).toContain('/assets/main-v2.js')
    // 但桶里的 /index.html 暂不覆写（v2 资产尚未落盘）
    expect(await (await shell.match(`${ORIGIN}/index.html`)).text()).toContain('/assets/main-v1.js')

    // v2 关键资产落盘后，再次导航即可正常更新 /index.html
    await shell.put(`${ORIGIN}/assets/main-v2.js`, new Response('v2-js', { status: 200 }))
    await shell.put(`${ORIGIN}/assets/main-v2.css`, new Response('v2-css', { status: 200 }))
    await sw.dispatchFetch({
      method: 'GET',
      mode: 'navigate',
      url: `${ORIGIN}/`,
      headers: new Headers(),
    })
    expect(await (await shell.match(`${ORIGIN}/index.html`)).text()).toContain('/assets/main-v2.js')
  })
})
