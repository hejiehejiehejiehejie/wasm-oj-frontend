// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 入口路由测试：只验「该走哪条管道」与「诊断有没有接上」。
 *
 * 这里必须把三个重模块挡掉：
 *   - `monaco-setup.js`（走 vite 别名 `monaco-esm/*`，vitest 配置里没有别名，真引入会解析失败）；
 *   - `domAdapter.js`（旧通道的全部实现，本测试只关心它有没有被调用）；
 *   - `diagBlackbox.js`（真实现会建一块 fixed 浮层，测起来既慢又要清理）。
 */
const hoisted = vi.hoisted(() => ({
  legacyCalls: [],
  legacyDisposed: 0,
  boxes: [],
}))

vi.mock('../../../../monaco-setup.js', () => ({
  monaco: {
    editor: { EditorOption: { fontInfo: 105, readOnly: 104 } },
    Selection: class {},
    Range: class {},
  },
}))

vi.mock('../../textareaCompat/domAdapter.js', () => ({
  attachMonacoInputCompat: (...args) => {
    hoisted.legacyCalls.push(args)
    const dispose = () => {
      hoisted.legacyDisposed += 1
    }
    return Object.assign(dispose, {
      dispose,
      isComposing: () => false,
      flushComposition: () => Promise.resolve(false),
    })
  },
}))

vi.mock('../../textareaCompat/diagBlackbox.js', () => ({
  createDiagBlackbox: ({ enabled }) => {
    const box = {
      enabled,
      events: [],
      surface: 'unknown',
      disposed: 0,
      record(entry) {
        if (enabled) box.events.push(entry)
      },
      setSurface(next) {
        box.surface = next
      },
      dispose() {
        box.disposed += 1
      },
    }
    hoisted.boxes.push(box)
    return box
  },
}))

const { installMonacoInputCompat } = await import('../../textareaCompat/index.js')
const { EDITOR_SETTINGS_DEFAULTS, editorOptions } = await import('../../../editorOptions.js')

function setUrl(search) {
  window.history.replaceState({}, '', `/${search}`)
}

function createEditorHarness() {
  const host = document.createElement('div')
  const editorDom = document.createElement('div')
  editorDom.className = 'monaco-editor'
  const inputarea = document.createElement('textarea')
  inputarea.className = 'inputarea'
  editorDom.appendChild(inputarea)
  host.appendChild(editorDom)
  document.body.appendChild(host)

  const selection = {
    isEmpty: () => true,
    getStartPosition: () => ({ lineNumber: 1, column: 1 }),
  }

  const editor = {
    getDomNode: () => editorDom,
    getModel: () => ({ getValueInRange: () => '' }),
    getSelection: () => selection,
    getSelections: () => [selection],
    getPosition: () => ({ lineNumber: 1, column: 1 }),
    getLayoutInfo: () => ({ contentLeft: 60, contentWidth: 500, height: 400 }),
    getScrolledVisiblePosition: () => ({ left: 60, top: 0, height: 18 }),
    getOption: () => null,
    revealPosition: vi.fn(),
    pushUndoStop: vi.fn(),
    executeEdits: vi.fn(),
    trigger: vi.fn(),
  }

  return { host, editorDom, inputarea, editor }
}

const mounted = []

function setup(url) {
  setUrl(url)
  const harness = createEditorHarness()
  mounted.push(harness)
  return harness
}

beforeEach(() => {
  hoisted.legacyCalls.length = 0
  hoisted.legacyDisposed = 0
  hoisted.boxes.length = 0
  window.localStorage.clear()
})

afterEach(() => {
  while (mounted.length > 0) {
    const harness = mounted.pop()
    harness.host.remove()
  }
  window.localStorage.clear()
  setUrl('')
})

describe('installMonacoInputCompat / routing', () => {
  it('takes the legacy pipeline by default and never mounts a blind proxy', () => {
    const harness = setup('')

    const handle = installMonacoInputCompat(harness.editor, harness.host)

    expect(hoisted.legacyCalls).toHaveLength(1)
    expect(hoisted.boxes).toHaveLength(0)
    expect(harness.editorDom.querySelector('.blind-ime-proxy')).toBeNull()
    expect(harness.inputarea.getAttribute('inputmode')).toBeNull()

    // 旧通道句柄：可调用 + .dispose + 两个方法
    expect(typeof handle).toBe('function')
    expect(handle.dispose).toBe(handle)
    expect(handle.isComposing()).toBe(false)
    handle.dispose()
    expect(hoisted.legacyDisposed).toBe(1)
  })

  it('switches to the blind adapter when ?blind-ime=1 is present', () => {
    const harness = setup('?blind-ime=1')

    const handle = installMonacoInputCompat(harness.editor, harness.host)

    expect(hoisted.legacyCalls).toHaveLength(0)
    expect(harness.editorDom.querySelector('.blind-ime-proxy')).not.toBeNull()
    expect(harness.editorDom.querySelectorAll('.blind-ime-proxy')).toHaveLength(2)
    expect(harness.inputarea.getAttribute('inputmode')).toBe('none')
    expect(handle.getProxyElement()).toBeInstanceOf(HTMLTextAreaElement)
  })

  it('honours the stored blind-ime flag as well as the URL', () => {
    window.localStorage.setItem('blind-ime', '1')
    const harness = setup('')

    installMonacoInputCompat(harness.editor, harness.host)

    expect(hoisted.legacyCalls).toHaveLength(0)
    expect(harness.editorDom.querySelector('.blind-ime-proxy')).not.toBeNull()
  })

  it('wires the blackbox surface and a ready record when ?paste-diag=1 is on', () => {
    const harness = setup('?blind-ime=1&paste-diag=1')

    installMonacoInputCompat(harness.editor, harness.host)

    expect(hoisted.boxes).toHaveLength(1)
    const box = hoisted.boxes[0]
    expect(box.enabled).toBe(true)
    expect(box.surface).toBe('blind-ime-proxy')
    expect(box.events).toHaveLength(1)
    expect(box.events[0]).toMatchObject({ type: 'ready', channel: 'blind-ime-proxy' })
    expect(box.events[0].reason).toBe('surface=blind-ime-proxy sentinelLen=2')
  })

  it('creates a muted blackbox when the diag flag is absent', () => {
    const harness = setup('?blind-ime=1')

    installMonacoInputCompat(harness.editor, harness.host)

    expect(hoisted.boxes).toHaveLength(1)
    expect(hoisted.boxes[0].enabled).toBe(false)
    expect(hoisted.boxes[0].events).toHaveLength(0)
  })
})

describe('installMonacoInputCompat / blind dispose', () => {
  it('tears down the proxy, the overlay, the inputmode pin and the owned blackbox', () => {
    const harness = setup('?blind-ime=1&paste-diag=1')
    const handle = installMonacoInputCompat(harness.editor, harness.host)

    handle.dispose()

    expect(harness.editorDom.querySelector('.blind-ime-proxy')).toBeNull()
    expect(harness.editorDom.querySelector('.blind-ime-flush-proxy')).toBeNull()
    expect(harness.editorDom.querySelector('.blind-ime-overlay')).toBeNull()
    expect(harness.editorDom.classList.contains('blind-ime-active')).toBe(false)
    expect(harness.inputarea.hasAttribute('inputmode')).toBe(false)
    expect(hoisted.boxes[0].disposed).toBe(1)
  })

  it('is safe to call twice and through the callable form', () => {
    const harness = setup('?blind-ime=1')
    const handle = installMonacoInputCompat(harness.editor, harness.host)

    handle.dispose()
    handle()

    expect(hoisted.boxes[0].disposed).toBe(1)
  })
})

describe('installMonacoInputCompat / one switch drives both pipes', () => {
  /**
   * `editorOptions().editContext` 与这里的管道选择必须**同开同关**：editContext 为 true
   * （Monaco 原生 EditContext 通道）却挂了盲写代理框，等于两个输入宿主抢同一份输入。
   * 三个状态各验一次：默认（jsdom = 桌面）、强开、逃生。
   */
  it('keeps editContext and the routing in lockstep in all three states', () => {
    const cases = [
      { url: '', editContext: true },
      { url: '?blind-ime=1', editContext: false },
      { url: '?blind-ime=0', editContext: true },
    ]

    for (const item of cases) {
      const harness = setup(item.url)
      expect(editorOptions(EDITOR_SETTINGS_DEFAULTS).editContext).toBe(item.editContext)

      installMonacoInputCompat(harness.editor, harness.host)
      const mountedBlindProxy = harness.editorDom.querySelector('.blind-ime-proxy') !== null
      expect(mountedBlindProxy).toBe(!item.editContext)
    }
  })
})
