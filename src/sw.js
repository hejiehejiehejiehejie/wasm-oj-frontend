/* unnamed 的 Service Worker —— **源码模板**，构建产物是同路径的 dist/sw.js。

   目标：装完外壳即可离线打开，所以 install 阶段只预缓存「构建产物 + 静态资源」。
   **语言工具链不预缓存**（C++ 约 38MB / CPython 24MB）：用户用哪个语言才拉哪个。
   Python 仍由 fetch 处理器的 cacheFirst 按 /wasm/ 前缀写进 TOOLCHAIN_CACHE；
   **C++ 工具链自 2026-11-22 起由页面 / Worker 直接写桶**（见边界 7），SW 只透传。
   拉过一次之后同样能离线用，这样不为「可能用不到的语言」在安装时强占带宽与配额。
   **题解渲染器（/md/，katex + marked）同理**：它不算构建产物，进不了
   precache-manifest，用户在设置里点「下载」时才由页面写进 MD_CACHE。

   七条边界：
   1) 不能拦截跨域请求 —— 判题服务地址是用户在顶栏填的，SW 一旦插手就会变成 CORS 事故；
   2) 构建产物带内容哈希，不能在源码里硬编码文件名，安装时去读构建期生成的
      /precache-manifest.json（见 vite.config.js 的 cp-precache-manifest 插件）；
   3) 不能拦截 /api/* —— 那是**随时会变**的数据（同一 handle 的云端配置每次上传都换一份），
      没有内容哈希可依赖，落进 cacheFirst 就等于把第一次读到的那份永久钉死。
      见下面 fetch 处理器里的放行判断。
   4) 同理不能拦 /manifest.webmanifest（2026-10-14 加）—— 它也是**会变、且没有内容哈希**的
      文件。原本它进 STATIC_ASSETS 预缓存、之后又被 fetch 的 cacheFirst 兜底写进外壳桶，
      而外壳桶在 activate 的白名单里**永不过期**：线上 theme_color 改了，装了应用的设备
      却一直读旧的那份。实感就是安卓上「添加到主屏后那条状态栏永远是旧配色」
      （2026-10-14 实测：设备停在 10-04 那版的 `#2a2a2b`，线上早已是 `#1c1c1c`）。
      它不必离线可用，直接放行给网络。
   5) 站点图标一组（`/favicon.svg`、`/favicon.ico`、`/icons/*.png`）同样不能拦
      （2026-10-15 加）—— 与 4 是同一条判据：**会变、路径里又没有内容哈希**。它们原先
      躺在 STATIC_ASSETS 里，被 cacheFirst 钉进那个永不过期的外壳桶，于是「图换了、
      老设备永远看不到新的」。实感：把图标的白底改成透明圆角重新发版后，用户反复看到
      白底、普通刷新一直是旧的、偶尔一次硬刷新（绕过 SW）才对，过一会又变回去 ——
      因为只有那一次是网络给的，其余都吃桶里那份装机时的图（2026-10-15 CDP 实测：
      标签页的 `/favicon.ico` 请求 `fromServiceWorker: true`；把旧图塞进桶后普通刷新
      拿到旧图、`Network.setBypassServiceWorker` 后再刷才拿到新图）。
      图标不必离线可用（离线时页面本来就靠外壳桶渲染），放行给网络。
   6) PCH（`*.pch.br`）不进 Cache Storage（2026-11-03 加）—— 页面把它存在 IndexedDB
      （`cp-pch`），编译与语法检查只从那里读；SW 再存一份纯属冗余，而且 Cache API 存的是
      **解压后**的 body（实测请求头 `Content-Length` 8.29MB，桶里占 18.37MB）。
      更麻烦的是它会在同目录里换名（改编译参数 / 改万能头），旧条目落在「当前版本前缀」
      里，`pruneLegacyToolchainCache` 的版本判据清不到，只能永久占着。放行进网络即可：
      资源自带 `immutable, max-age=1y` 的 HTTP 磁盘缓存，IndexedDB 被手动清掉时照样
      免流量恢复。
   7) 工具链新格式（`*.gzbin` 与 `__toolchain_manifest__.json`）**纯透传网络**（2026-11-22 加，
      边界 1 的单一写入源原则）—— 它们只由页面 / Worker 通过 services/toolchainStore.js
      直接写 `cp-toolchain`。SW 一旦也走 cacheFirst 或写桶，就会出现同键并发双写
      （存储锁冲突、双倍内存），而且「修复重下」时旧坏缓存会被 SW 原样吐回给下载逻辑。
      回退读旧条目（`.br`）也由页面侧的 `caches.match` 完成，不需要 SW 插手。

   ⚠ 下面用到的桶名常量（SHELL_CACHE / TOOLCHAIN_CACHE / MD_CACHE / LEGACY_BUCKETS）
   **不在本文件里定义**。SW 是 classic worker，没有 import，读不到 services/storageNames.js，
   所以它们由 vite.config.js 的 cp-service-worker 插件在构建期（dev 下是每次请求）
   生成一段 `const …` 声明前置到这份源码上 —— 要看定义和改名注意事项，去那个文件。 */

// 主应用外壳在 SHELL_CACHE 里只保留唯一规范键 `/index.html`：
// 过去同时存 `'/'` 与 `'/index.html'`，在线导航只覆写 `'/index.html'`、离线匹配却先命中
// 旧的 `'/'`，发版后旧 `'/'` 指向已被 activate 回收的旧 `main-*.js` 会直接白屏。
// 另外，`/manifest.webmanifest`、站点图标（`/favicon.*`、`/icons/*`）、`public/extension/*.zip`
// 与 `public/fonts/*.woff2` 都不进预缓存（理由见文件头边界 4 / 5 与 vite.config.js）。
const SHELL_ENTRY = '/index.html'

/**
 * 判断是否为主应用外壳导航路径：`/`、`/index.html`，以及云配置入口 `/<handle>`
 * （线上由 vercel.json / EdgeOne 的 rewrite 交给 index.html 渲染，规则与 cloudEntry.js 的
 * HANDLE_PATH 一致：单段、不带点号）。`/<handle>` 也必须按外壳处理 —— 按自身 URL 另存一份
 * HTML 时没有资产配对保护，发版后离线打开（或 PWA 内刷新）会拿到指向已回收脚本的旧页面。
 */
const HANDLE_PATH = /^\/[A-Za-z0-9_-]+\/?$/
function isShellNavigationPath(pathname) {
  return pathname === '/' || pathname === '/index.html' || HANDLE_PATH.test(pathname)
}

/**
 * 从外壳 HTML 里提取直接引用的 `/assets/*` 关键首屏资产（`main-*.js` / `main-*.css` 等）。
 * 用于 install 阶段的原子配对预缓存、在线回填保护以及 activate 清理兜底，保证
 * `SHELL_CACHE` 里的 `/index.html` 永远不会指向缺失的构建产物。
 */
function extractShellAssetUrls(html) {
  const urls = new Set()
  const pattern = /<(?:script|link)\b[^>]*?\b(?:src|href)=["'](\/assets\/[^"'?#]+)["']/gi
  let match
  while ((match = pattern.exec(html)) !== null) {
    urls.add(match[1])
  }
  return [...urls]
}

/**
 * 剥离 `redirected` 标记：若服务端对入口路径做过跳转，带 `redirected: true` 的缓存响应
 * 直接回给 `mode === 'navigate'` 请求会被浏览器拒绝。保留原始状态码与响应头（含 COOP/COEP）。
 */
function toCleanResponse(response) {
  if (!response.redirected) return response
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: new Headers(response.headers),
  })
}

/**
 * 工具链桶里**旧条目**的存储编码标记（2026-11-05 加，P3）。
 *
 * 历史：那时 `.br` 靠 `Content-Encoding: br` 让浏览器透明解压，Cache API 落桶的是
 * 77.3MB 的解压态，SW 只好用 `CompressionStream('gzip')` 再压一遍。这个头就是
 * 「桶里这份是 gzip」的标记，读取时必须解压。
 *
 * 2026-11-22 起新链路换成 `*.gzbin`（服务端就是 gzip 字节、页面原样落桶），
 * 写入完全由 services/toolchainStore.js 负责，**SW 不再参与**；`activate` 里那次
 * 全量重压缩迁移也已删除（手机端在 SW 里压 89MB 几乎注定被系统随时杀掉）。
 * 这个标记只留给老用户桶里的旧条目做读取兼容 —— 新写入的条目同样带它，
 * 但那是 toolchainStore 写的，与下面这两个常量无关。
 */
const STORAGE_ENCODING_HEADER = 'x-cp-storage-encoding'
const STORAGE_ENCODING_GZIP = 'gzip'


// 非关键资产逐条容错：已存在则跳过（文件名带内容哈希），单条失败不阻断安装，
// 之后真正请求时再由 cacheFirst 补齐。
async function addAllSafe(cache, urls) {
  await Promise.all(
    urls.map(async (url) => {
      try {
        if (await cache.match(url, { ignoreVary: true })) return
        const response = await fetch(url)
        if (response.ok) await cache.put(url, response)
      } catch {
        /* 容错：单条次要资产失败不影响主外壳安装 */
      }
    }),
  )
}

// 关键首屏资产（main-*.js / main-*.css）严格落盘：任意一条拉取或写入失败就抛错中止本次
// install，让浏览器继续保留上一版完整可用的 SW 与缓存，绝不在残缺状态下 skipWaiting + 删旧资产。
async function cacheAssetStrict(cache, url) {
  if (await cache.match(url, { ignoreVary: true })) return
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Precache failed (${response.status}): ${url}`)
  await cache.put(url, response)
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const manifestResp = await fetch('/precache-manifest.json', { cache: 'no-store' })
      if (!manifestResp.ok) throw new Error(`Manifest fetch failed (${manifestResp.status})`)
      const manifest = await manifestResp.json()
      if (!Array.isArray(manifest) || manifest.length === 0) {
        throw new Error('Precache manifest is empty')
      }

      // 绕过 HTTP / CDN 缓存拉取最新外壳 HTML（请求 `/` 而非 `/index.html` 以避开 cleanUrls 重定向），
      // 校验它引用的首屏资产都在本次清单里，避免发版窗口 CDN 偏斜把旧 HTML 写进新版本。
      const htmlResp = await fetch('/', { cache: 'no-store' })
      if (!htmlResp.ok) throw new Error(`Shell HTML fetch failed (${htmlResp.status})`)
      const contentType = htmlResp.headers.get('content-type') || ''
      if (!contentType.includes('text/html')) {
        throw new Error(`Unexpected shell content-type: ${contentType}`)
      }
      const htmlText = await htmlResp.clone().text()
      const criticalAssets = extractShellAssetUrls(htmlText)
      const manifestSet = new Set(manifest)
      if (criticalAssets.length === 0 || criticalAssets.some((url) => !manifestSet.has(url))) {
        throw new Error('Shell HTML does not match precache manifest')
      }

      const shell = await caches.open(SHELL_CACHE)
      // 1) 先把 HTML 引用的关键首屏资产全部落盘，确认完整后再覆写 `/index.html`
      await Promise.all(criticalAssets.map((url) => cacheAssetStrict(shell, url)))
      await shell.put(SHELL_ENTRY, toCleanResponse(htmlResp))
      // 顺手清掉旧版本遗留的 `'/'` 冗余键
      await shell.delete('/').catch(() => {})

      // 2) 其余次要构建产物（worker、语言高亮、样式等）容错预缓存
      const criticalSet = new Set(criticalAssets)
      const secondaryAssets = manifest.filter((url) => !criticalSet.has(url))
      await addAllSafe(shell, secondaryAssets)

      await self.skipWaiting()
    })(),
  )
})

/**
 * 把改名前的旧桶原样搬进新桶，再删掉旧桶。
 *
 * 逐条 `put` 时把旧桶 match 出来的 Response 直接交出去，靠 Cache API 自己流式落盘，
 * 不把 76MB 读进内存（`response.blob()` 那种写法在老设备上会直接崩）。
 * 任一条出错就整个放弃、**不删旧桶** —— 让下面那趟白名单清理兜底删掉它，
 * 用户最多重下一次，好过留一个半拉子新桶让工具链加载失败。
 */
async function migrateLegacyBuckets() {
  for (const [from, to] of LEGACY_BUCKETS) {
    try {
      const names = await caches.keys()
      if (!names.includes(from)) continue

      const source = await caches.open(from)
      const target = await caches.open(to)
      for (const request of await source.keys()) {
        if (await target.match(request)) continue
        const response = await source.match(request)
        if (response) await target.put(request, response)
      }
      await caches.delete(from)
    } catch {
      /* 搬不动就交给下面那趟清理处理 */
    }
  }
}

/**
 * 外壳桶里永远要留的唯一入口键。清单只管「按 URL 取」的静态资产，外壳不在清单里 ——
 * 离线兜底统一靠 `caches.match('/index.html')` 取，历史遗留的 `'/'` 键会在回收时顺带删掉。
 */
const SHELL_ALWAYS_KEEP = [SHELL_ENTRY]

/**
 * 「上一代」保留记录：存在外壳桶里的一份 JSON（内容是最近一次 activate 时的 retain 清单）。
 *
 * 为什么要多留一代：SW 用 skipWaiting + clients.claim，新版一激活就接管**仍开着的旧页面**。
 * 旧页面跑的是旧版 main-*.js，它按需加载的懒加载 chunk（cpp / python / markdown /
 * semanticHover / cfWorker / wasi.worker …）都是旧哈希。若 activate 只留新版清单，这些文件
 * 当场就被删：此时断网（或服务端只保留当次构建、在线也 404），旧页面里的对应功能就加载失败。
 *
 * 规则：每次回收保留「新清单 ∪ 记录里的上一代清单」，然后把记录更新为新清单。于是第 N-1 代
 * 的资产会活到第 N+1 代激活为止 —— 桶里最多两代，不会无限堆积。
 * 从没有记录的旧 SW 升上来的那一次，拿不到上一代清单，就把桶里现有的 `/assets/*` 整体当作上一代保留。
 */
const RETAIN_RECORD = '/__sw-retain-record__.json'

async function readRetainRecord(cache) {
  try {
    const response = await cache.match(RETAIN_RECORD, { ignoreVary: true })
    if (!response) return null
    const list = await response.json()
    return Array.isArray(list) ? list : null
  } catch {
    return null
  }
}

/**
 * 清掉外壳桶里「这一版再没人要」的条目 —— **清单驱动的回收**。
 *
 * 为什么必须有这一趟：install 只往桶里**加**，activate 的清理又是按**整桶**删的
 * （见下面白名单），同桶内的旧条目没有任何一条代码会回收。外壳桶里会攒下三类残骸：
 *   · 构建产物带内容哈希（每发一次版就多一份新的 `main-*.js`，4.3–4.5MB）、字体文件名
 *     带字体内部版本、扩展安装包文件名带扩展版本；
 *   · `networkFirstNavigation` 按 request 存的导航条目 —— 站点的 `/<handle>` 入口页
 *     「一 handle 一个 key」，换个人打开就多一条，谁也不会再删；
 *   · 带查询串的 key（`fetch('/retain-manifest.json?v=<时间戳>')` 这类绕缓存请求），
 *     时间戳每次都不同，按 pathname 判重根本认不出来。
 * 实测 2026-10-25：`cp-shell-v5` 68 条 / 约 170MB，只有 16 条 / 5.2MB 是当前这版。
 *
 * 所以判据只有一条：**不在 `/retain-manifest.json` 的 shell 清单里就删**（外加两份
 * 外壳入口，见 SHELL_ALWAYS_KEEP）。清单列的是「这一版还部署着的 URL」，任何其它 key
 * 都是不会再被按原样取用的死数据。带查询串的 key 按**整串**比对 —— 只比 pathname 的话，
 * `/retain-manifest.json` 在清单里就能把它的无数个 `?v=` 变体全保下来。
 * 例外：上一代的清单（见 RETAIN_RECORD）再多留一代，给发版时仍开着的旧页面兜底。
 *
 * 代价是 `/guide.html`、`/notice.html` 这类固定 URL 的导航页也会在 activate 时被删掉：
 * 它们不堆积，但也不是这一版的资产。下一次打开那页会照常回填；这之间若断网打开，
 * 拿到的就是外壳（`networkFirstNavigation` 的兜底），不是那一页 —— 可以接受。
 *
 * 清单（vite.config.js 的 cp-retain-manifest 生成）拿不到 ——网络抖动 / 部署中 /
 * 上一版根本没这个文件——就整趟放弃：宁可这一轮不清，也不能在清单为空时把当前外壳
 * 删光，那会让离线打开直接白屏。
 *
 * 工具链那半不在这里：`cp-toolchain` 里的旧目录由页面侧
 * `runnoSandbox.pruneLegacyToolchainCache()` 按当前资产前缀回收（SW 读不到版本号，
 * 硬编码一张「要清哪一代」的表又会漏掉下一代）。
 */
async function pruneStaleShellArtifacts() {
  const cache = await caches.open(SHELL_CACHE)
  // 无论清单能否拉到，都先把历史遗留的 `'/'` 键删掉（现已统一只用 `/index.html`）
  await cache.delete('/').catch(() => {})

  let retain
  try {
    const response = await fetch('/retain-manifest.json', { cache: 'no-store' })
    if (!response.ok) return
    retain = await response.json()
  } catch {
    return
  }
  const keepList = retain?.shell
  if (!Array.isArray(keepList) || keepList.length === 0) return

  const keep = new Set([...SHELL_ALWAYS_KEEP, RETAIN_RECORD, ...keepList])
  const existingKeys = await cache.keys()

  // 上一代资产再留一代（见 RETAIN_RECORD）。没有记录时把现有 `/assets/*` 整体当作上一代。
  const previous = await readRetainRecord(cache)
  if (previous) {
    for (const url of previous) keep.add(url)
  } else {
    for (const request of existingKeys) {
      const url = new URL(request.url)
      if (!url.search && url.pathname.startsWith('/assets/')) keep.add(url.pathname)
    }
  }

  // 二道防线：把当前桶里 `/index.html` 实际引用的 `/assets/*` 一并放进白名单，
  // 任何竞态下都绝不删掉已缓存外壳所依赖的脚本与样式。
  try {
    const cachedShell = await cache.match(SHELL_ENTRY, { ignoreVary: true })
    if (cachedShell) {
      for (const assetUrl of extractShellAssetUrls(await cachedShell.text())) {
        keep.add(assetUrl)
      }
    }
  } catch {
    /* 读壳失败时不阻断正常回收 */
  }

  await Promise.all(
    existingKeys.map((request) => {
      const url = new URL(request.url)
      const key = url.search ? `${url.pathname}${url.search}` : url.pathname
      return keep.has(key) ? null : cache.delete(request)
    }),
  )

  // 把「这一代」记下来，下次发版时它就是要多留一代的「上一代」
  await cache
    .put(
      RETAIN_RECORD,
      new Response(JSON.stringify(keepList), {
        headers: { 'content-type': 'application/json' },
      }),
    )
    .catch(() => {})
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await migrateLegacyBuckets()
      // 白名单：这三个桶之外的缓存一律删掉（旧外壳桶、上一代工具链桶都在这趟里清）
      const keep = new Set([SHELL_CACHE, TOOLCHAIN_CACHE, MD_CACHE])
      const names = await caches.keys()
      await Promise.all(names.map((name) => (keep.has(name) ? null : caches.delete(name))))
      await pruneStaleShellArtifacts()
      // 工具链的新格式（.gzbin + manifest）只在页面侧落桶，SW 不做任何迁移 / 重压缩：
      // 手机端在 SW 里压 89MB 会被系统随时杀掉，而且和页面的 cache.put 会变成同键双写。
      await self.clients.claim()
    })(),
  )
})

// 导航走网络优先：这样重新部署后刷新一次就能拿到新外壳，断网时再退回缓存里的 /index.html。
//
// 两条一致性约束：
// 1) 只有「/ 与 /index.html」配覆写 `/index.html`，其余独立页面（/guide.html 等）按自身 URL 存；
//    且离线遇到 `/` 时直取 `/index.html`，绝不读取历史遗留的 `'/'` 键。
// 2) 在线拿到新的主外壳 HTML 时，仅当它引用的 `/assets/*` 已全部在桶里（或桶里尚无外壳）
//    才覆写 `/index.html` —— 若刚发版新版 `main-*.js` 还没落盘，就留给随后触发的 SW install
//    原子更新，避免中途断网把桶里原本完好的旧版外壳冲成“新 HTML + 无脚本”的半成品。
async function networkFirstNavigation(event, request) {
  const path = new URL(request.url).pathname
  const isShell = isShellNavigationPath(path)
  try {
    const response = await fetch(request)
    if (response.ok) {
      const copy = response.clone()
      const write = (async () => {
        const cache = await caches.open(SHELL_CACHE)
        if (!isShell) {
          await cache.put(request, toCleanResponse(copy))
          return
        }
        // 只认真正的外壳 HTML：不是 text/html、或里面一个 /assets/ 引用都没有（错误页 / 网关
        // 兜底页之类），一律不覆写，否则离线时拿到的就是那张无脚本的页面。
        if (!(copy.headers.get('content-type') || '').includes('text/html')) return
        const refs = extractShellAssetUrls(await copy.clone().text())
        if (refs.length === 0) return
        const hasShell = Boolean(await cache.match(SHELL_ENTRY, { ignoreVary: true }))
        if (hasShell) {
          const checks = await Promise.all(
            refs.map((url) => cache.match(url, { ignoreVary: true })),
          )
          if (checks.some((hit) => !hit)) return
        }
        await cache.put(SHELL_ENTRY, toCleanResponse(copy))
      })().catch(() => {})
      if (typeof event.waitUntil === 'function') event.waitUntil(write)
    }
    return response
  } catch {
    const cached = isShell
      ? await caches.match(SHELL_ENTRY, { ignoreVary: true })
      : (await caches.match(request, { ignoreVary: true })) ??
        (await caches.match(SHELL_ENTRY, { ignoreVary: true }))
    return cached ?? Response.error()
  }
}

// 首屏入口产物（`main-*.js` / `main-*.css`）：文件名带内容哈希，发版一换名，
// 旧名就从部署里消失。页面若还跑着旧外壳 HTML，就会来要一个 404 的旧名字。
const SHELL_ASSET_PATH = /^\/assets\/main-[^/]+\.(?:js|css)$/

// 2026-12-11：兜住「旧外壳 + 已回收资产」这种必坏组合。
// 页面自身的自愈脚本只存在于新外壳 HTML 里，卡住的旧会话跑的是旧 JS，永远等不到它；
// 但 SW 会在这些设备的每次启动里更新，所以由 SW 看到入口产物 404 时替页面重新导航
// （带 `_recover` 时间戳绕开 CDN 同键缓存）。10 秒内最多一次，避免构建真缺文件时反复刷新。
let staleRecoveryAt = 0
async function recoverStaleDocument() {
  if (!self.clients || typeof self.clients.matchAll !== 'function') return
  const now = Date.now()
  if (now - staleRecoveryAt < 10_000) return
  staleRecoveryAt = now
  try {
    const clients = await self.clients.matchAll({ type: 'window' })
    await Promise.all(
      clients.map((client) => {
        const url = new URL(client.url)
        url.searchParams.set('_recover', String(now))
        return client.navigate(url.href).catch(() => {})
      }),
    )
  } catch {
    /* 没有受控窗口 / 浏览器不支持 navigate：交给页面自己的提示 */
  }
}

// 2026-12-11：**类型门禁**。EdgeOne 对不存在的 `/assets/*` 不回 404，而是回退到
// index.html（200 + HTML body）。旧外壳请求已回收的旧哈希时，这份 HTML 会被当成
// 「成功的样式/脚本」写进外壳桶；之后再读到它，Firefox 按 MIME 拒绝应用样式，
// 页面就永远无样式、且找不到任何 404 可救。这里按请求的 dest 校验 MIME：
// 不匹配的缓存条目直接删掉并回源，不匹配的网络响应不落桶，并当作发版错配去自愈。
const ASSET_MIME = { style: /^text\/css\b/i, script: /^(?:text|application)\/javascript\b/i }
function mimeMatches(request, response) {
  const want = ASSET_MIME[request.destination]
  if (!want) return true
  return want.test(response.headers.get('content-type') || '')
}

// 构建产物、工具链与题解渲染器都带 immutable 语义（文件名带哈希 / 目录名固定且带版本），
// 可以放心缓存优先。匹配带 `ignoreVary: true`，避免 CDN 返回 `Vary: Accept / Origin`
// 导致 SW `fetch()` 预缓存与页面 `<script crossorigin>` / `<link>` 请求无法命中同一条缓存。
async function cacheFirst(event, request) {
  const cached = await caches.match(request, { ignoreVary: true })
  if (cached && mimeMatches(request, cached)) return serveCachedToolchain(cached)
  if (cached) {
    // 桶里那条是错的（HTML 冒充 CSS / JS），删掉后按未命中处理
    const drop = caches
      .open(bucketFor(request.url))
      .then((cache) => cache.delete(request, { ignoreVary: true }))
      .catch(() => {})
    if (typeof event.waitUntil === 'function') event.waitUntil(drop)
  }

  const response = await fetch(request)
  const isShellAsset = SHELL_ASSET_PATH.test(new URL(request.url).pathname)
  if (
    typeof event.waitUntil === 'function' &&
    isShellAsset &&
    (response.status === 404 || !mimeMatches(request, response))
  ) {
    event.waitUntil(recoverStaleDocument())
  }
  if (response.ok && response.type === 'basic' && mimeMatches(request, response)) {
    // 工具链按 gzip 落盘（见 STORAGE_ENCODING_HEADER）：浏览器已经把 br 解开了，
    // 只有我们自己重压一遍，配额才会从 89MB 掉到 25MB。
    if (bucketFor(request.url) === TOOLCHAIN_CACHE && response.body) {
      return storeCompressedToolchain(event, request, response)
    }
    const copy = response.clone()
    const write = caches
      .open(bucketFor(request.url))
      .then((cache) => cache.put(request, copy))
      .catch(() => {})
    if (typeof event.waitUntil === 'function') event.waitUntil(write)
  }
  return response
}

/**
 * 把缓存里的工具链条目还原成「解压态」再交出去。
 *
 * 新条目带 `x-cp-storage-encoding: gzip`，要过一遍 `DecompressionStream('gzip')`；
 * 旧条目（没有这个头）本来就是解压态，原样返回 —— 老用户的桶里两种都可能存在，
 * 2026-11-22 删除全量迁移之后仍要能读。
 *
 * 构造新 Response 时**必须保留 `Content-Type`**：工具链是 `application/wasm`，
 * 丢了它 `WebAssembly.compileStreaming` 会直接抛
 * `TypeError: Incorrect response MIME type. Expected 'application/wasm'`。
 */
function serveCachedToolchain(cached) {
  if (cached.headers.get(STORAGE_ENCODING_HEADER) !== STORAGE_ENCODING_GZIP) return cached
  if (typeof DecompressionStream === 'undefined' || !cached.body) return cached
  const headers = new Headers(cached.headers)
  headers.delete(STORAGE_ENCODING_HEADER)
  headers.delete('content-length')
  headers.delete('content-encoding')
  return new Response(cached.body.pipeThrough(new DecompressionStream(STORAGE_ENCODING_GZIP)), {
    status: cached.status,
    statusText: cached.statusText,
    headers,
  })
}

/**
 * 首次落盘：网络流拆成两路，一路原样回给调用方（保留 compileStreaming 的流式编译与
 * V8 的 wasm code cache），一路压成 gzip 写进桶。
 *
 * `event.waitUntil` 必须**在返回 Response 之前**注册：等 respondWith 的 promise 决议后
 * 再调会抛 `InvalidStateError: The event handler is already finished`。所以压缩写盘的
 * promise 在这里同步挂上，而不是在调用方 await 之后。
 *
 * tee 的缓存分支比客户端慢时会在 SW 里积压未消费缓冲 —— 这是这条路线唯一的内存风险，
 * 需要用低端机/限速实测 RSS（见方案 A 的风险项）。
 */
function storeCompressedToolchain(event, request, response) {
  if (typeof CompressionStream === 'undefined') return response
  const [clientBranch, cacheBranch] = response.body.tee()
  const headers = new Headers(response.headers)
  headers.set(STORAGE_ENCODING_HEADER, STORAGE_ENCODING_GZIP)
  headers.delete('content-length')
  headers.delete('content-encoding')
  const write = (async () => {
    const cache = await caches.open(TOOLCHAIN_CACHE)
    await cache.put(
      request,
      new Response(cacheBranch.pipeThrough(new CompressionStream(STORAGE_ENCODING_GZIP)), {
        status: response.status,
        statusText: response.statusText,
        headers,
      }),
    )
  })().catch(() => {
    /* 配额 / 中途取消：这次没存下不影响调用方，下次请求再补 */
  })
  if (typeof event.waitUntil === 'function') event.waitUntil(write)
  return new Response(clientBranch, response)
}

/**
 * 按路径前缀分桶：工具链与题解渲染器各自一桶（便于「卸载」整桶删掉），
 * 其余外壳资产进 SHELL_CACHE。
 */
function bucketFor(url) {
  if (url.includes('/wasm/')) return TOOLCHAIN_CACHE
  if (url.includes('/md/')) return MD_CACHE
  return SHELL_CACHE
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  // 跨域（判题服务）一律放行，交给页面自己处理 CORS
  if (url.origin !== self.location.origin) return

  // Range 请求的响应是 206，塞进 Cache Storage 会抛错，直接放行
  if (request.headers.has('range')) return

  // /api/* 一律放行（边界 3）：云端配置是**会变**的数据，必须每次问网络。
  // 之前它落到下面 cacheFirst 的兜底桶（即外壳桶 `cp-shell-*`），而那个桶在 activate 的
  // keep 白名单里永不过期 —— 同一台设备第二次点「下载到本机」拿回的永远是**第一次**读到的那份，
  // 表现就是「上传了新配置，云端同步却没起作用」。写入走 POST，本来就被上面的
  // method 判断挡掉了；这里要挡的是读配置的 GET /api/config/<handle>。
  if (url.pathname.startsWith('/api/')) return

  // SW 自身与两份构建清单：都是「每次构建都会变、无内容哈希」的元数据，页面侧读取时
  // （cfClient 的 `/retain-manifest.json?v=<时间戳>`）若落进 cacheFirst，每次都会往外壳桶
  // 多塞一条带时间戳的死条目。放行给网络，既不读也不写缓存。
  if (
    url.pathname === '/sw.js' ||
    url.pathname === '/precache-manifest.json' ||
    url.pathname === '/retain-manifest.json'
  )
    return

  // /manifest.webmanifest 与 /api/* 同类（边界 4）：会变、无内容哈希。放行进网络，
  // **既不读缓存也不写缓存** —— 下面 cacheFirst 在未命中时也会把响应写进兜底桶，
  // 只把它从 STATIC_ASSETS 里摘掉是不够的。
  // 影响面：安卓（Firefox 添加到主屏）那条状态栏的配色就取自这份 manifest 的 theme_color，
  // 被钉住 = 用户永远停在装机那一刻的配色，重装图标才解得开。
  if (url.pathname === '/manifest.webmanifest') return

  // 站点图标与上面两条同类（边界 5）：会变、无内容哈希。同样**既不读缓存也不写缓存** ——
  // 只把它从 STATIC_ASSETS 里摘掉是不够的：下面 cacheFirst 在未命中时照样会把响应写进
  // 兜底桶，下次改图又回到「改了不生效」。`/icons/` 用整目录前缀，将来加尺寸不必回来补。
  if (url.pathname === '/favicon.svg' || url.pathname === '/favicon.ico') return
  if (url.pathname.startsWith('/icons/')) return

  // PCH 归 IndexedDB 独占（边界 6）：这里**既不读也不写** —— 只从 STATIC_ASSETS 摘掉不够，
  // cacheFirst 在未命中时照样会把 18MB 解压后的 body 写进工具链桶。
  if (/\.pch\.br$/.test(url.pathname)) return

  // 工具链新格式（边界 7）：`*.gzbin`、页面提交的 manifest，以及构建期生成的静态清单
  // 都必须纯透传 —— 前两个只能由 toolchainStore 写（cacheFirst 会让旧坏缓存拦住
  // 「修复重下」）；静态清单虽小，但它是同版本内**可能随构建变**的元数据，
  // 被 cacheFirst 钉住会让下载侧拿旧尺寸去校验新字节，表现为「下载永远失败」。
  if (
    url.pathname.endsWith('.gzbin') ||
    url.pathname.endsWith('/__toolchain_manifest__.json') ||
    url.pathname.endsWith('/toolchain-assets.json')
  )
    return

  event.respondWith(
    request.mode === 'navigate'
      ? networkFirstNavigation(event, request)
      : cacheFirst(event, request),
  )
})
