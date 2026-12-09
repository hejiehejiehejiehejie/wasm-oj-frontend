// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachBlindImeAdapter } from '../blindDomAdapter.js'
import { DEFAULT_SENTINEL } from '../sentinelEngine.js'

const S = DEFAULT_SENTINEL
/** 退格吃掉哨兵最后一个字符后的残哨兵（'__' → '_'） */
const S1 = S.slice(0, 1)

/**
 * 组字预览用的中文串。
 *
 * 「纯 ASCII 组字漏网即杀」上线后，全 ASCII 的 `preview` 会被**立刻**提交并切框，
 * 于是「组字保持在预览态、等 compositionend」这个前提只能由非 ASCII 串来表达。
 * 所有测预览 / 结账 / 锚点的用例都改用这两个常量；ASCII 的漏网路径另有专门用例。
 */
const CJK = '\u4f60\u597d'
const CJK2 = '\u597d\u554a'

class MockSelection {
  constructor(startLineNumber, startColumn, endLineNumber = startLineNumber, endColumn = startColumn) {
    this.startLineNumber = startLineNumber
    this.startColumn = startColumn
    this.endLineNumber = endLineNumber
    this.endColumn = endColumn
    this.text = ''
  }

  isEmpty() {
    return this.startLineNumber === this.endLineNumber && this.startColumn === this.endColumn
  }

  getStartPosition() {
    return { lineNumber: this.startLineNumber, column: this.startColumn }
  }
}

class MockRange {
  constructor(startLineNumber, startColumn, endLineNumber = startLineNumber, endColumn = startColumn) {
    this.startLineNumber = startLineNumber
    this.startColumn = startColumn
    this.endLineNumber = endLineNumber
    this.endColumn = endColumn
  }
}

/** 同步 rAF：让覆盖层的渲染在断言前就已经落到 DOM 上，不必等真实的一帧 */
const immediateRaf = (cb) => {
  cb(0)
  return 1
}

function createHarness(options = {}) {
  const clock = { t: options.t ?? 0 }

  const host = document.createElement('div')
  const editorDom = document.createElement('div')
  editorDom.className = 'monaco-editor'

  const inputarea = document.createElement('textarea')
  inputarea.className = 'inputarea'
  editorDom.appendChild(inputarea)

  const findWidget = document.createElement('div')
  findWidget.className = 'find-widget'
  const findInput = document.createElement('input')
  findWidget.appendChild(findInput)
  editorDom.appendChild(findWidget)

  host.appendChild(editorDom)
  document.body.appendChild(host)

  const commands = []
  let selection = new MockSelection(1, 1, 1, 1)
  /** @type {Set<(e: any) => void>} */
  const cursorListeners = new Set()
  const model = {
    getValueInRange: (range) => (range && typeof range.text === 'string' ? range.text : ''),
  }

  // `create({ model: null })` 之后 Monaco 的 view 还没建，getDomNode() 会返回 null；
  // 真机上这条路径必须靠 host 兜底，否则覆盖层构造直接抛错、整条盲写管道半途中断。
  const domNodeRef = { node: options.domNodeInitiallyNull === true ? null : editorDom }

  const editor = {
    getDomNode: () => domNodeRef.node,
    getModel: () => model,
    getSelection: () => selection,
    getSelections: () => [selection],
    getPosition: () => ({ lineNumber: selection.startLineNumber, column: selection.startColumn }),
    revealPosition: vi.fn(),
    pushUndoStop: vi.fn(),
    executeEdits: vi.fn(),
    trigger: vi.fn((source, id, payload) => {
      commands.push({ source, id, payload })
    }),
    getLayoutInfo: () => ({ contentLeft: 60, contentWidth: 500, height: 400 }),
    getScrolledVisiblePosition: () => ({ left: 60, top: 0, height: 18 }),
    onDidChangeCursorPosition: (cb) => {
      cursorListeners.add(cb)
      return { dispose: () => cursorListeners.delete(cb) }
    },
    getOption: () => null,
    // Monaco 的 `hasTextFocus()` 判的是**它自己那颗 textarea** 有没有焦点。盲写把焦点搬到
    // 代理框之后它恒为 false —— 这里照实模拟，桥接有没有真的接上才测得出来。
    hasTextFocus: () => options.textFocusSelf === true,
  }

  const monacoApi = {
    Selection: MockSelection,
    Range: MockRange,
    editor: { EditorOption: { fontInfo: 105 } },
  }

  const adapter = attachBlindImeAdapter(editor, host, {
    monacoApi,
    now: () => clock.t,
    flushTimeoutMs: 60,
    overlayOptions: { raf: immediateRaf, cancelRaf: () => {} },
    ...(options.extraDeps || {}),
  })

  const activeProxy = () => adapter.getProxyElement()
  const allProxies = () => [...editorDom.querySelectorAll('textarea.blind-ime-proxy')]

  return {
    clock,
    host,
    editorDom,
    inputarea,
    findInput,
    editor,
    adapter,
    /** 永远指向**当前活跃**的那只代理框（乒乓切焦后会变） */
    get proxy() {
      return activeProxy()
    },
    /** 两只代理框的当前顺序：[A, B]，与活跃与否无关 */
    allProxies: allProxies,
    activeIndex: () => allProxies().indexOf(activeProxy()),
    commands,
    commandIds: () => commands.map((c) => c.id),
    /** 模拟外部（快捷键 / 程序化 setPosition）移动光标 */
    emitCursorChange: (position = { lineNumber: 1, column: 1 }) => {
      for (const cb of [...cursorListeners]) cb({ position })
    },
    /** 模拟 Monaco 延迟建出 .monaco-editor */
    revealDomNode: () => {
      domNodeRef.node = editorDom
    },
    setSelection: (sl, sc, el = sl, ec = sc, text = '') => {
      selection = new MockSelection(sl, sc, el, ec)
      selection.text = text
    },
    cleanup: () => {
      adapter.dispose()
      host.remove()
    },
  }
}

/** @returns {HTMLTextAreaElement} */
function proxyOf(harness) {
  return harness.proxy
}

function beginComposition(harness, data = '') {
  harness.proxy.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data }))
}

function updateComposition(harness, data) {
  harness.proxy.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data }))
}

function endComposition(harness, data) {
  harness.proxy.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data }))
}

function fireInput(harness, { value, inputType = 'insertText', isComposing = false } = {}) {
  if (typeof value === 'string') harness.proxy.value = value
  const event = new Event('input', { bubbles: true })
  Object.defineProperty(event, 'inputType', { value: inputType })
  Object.defineProperty(event, 'isComposing', { value: isComposing })
  harness.proxy.dispatchEvent(event)
  return event
}

function firePaste(harness, text) {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } })
  harness.proxy.dispatchEvent(event)
  return event
}

function fireKeydown(harness, init = {}) {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key: init.key,
    shiftKey: init.shiftKey === true,
    ctrlKey: init.ctrlKey === true,
    metaKey: init.metaKey === true,
    altKey: init.altKey === true,
  })
  if (init.isComposing === true) {
    Object.defineProperty(event, 'isComposing', { value: true })
  }
  if (typeof init.keyCode === 'number') {
    Object.defineProperty(event, 'keyCode', { value: init.keyCode })
  }
  harness.proxy.dispatchEvent(event)
  return event
}

/** 等 MutationObserver 的微任务队列跑完 */
function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

const mounted = []

function mount(options) {
  const harness = createHarness(options)
  mounted.push(harness)
  return harness
}

afterEach(() => {
  while (mounted.length > 0) mounted.pop().cleanup()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('attachBlindImeAdapter / mount & isolation', () => {
  it('mounts two peer proxies inside .monaco-editor with the required attributes', () => {
    const harness = mount()

    const proxies = harness.editorDom.querySelectorAll('textarea.blind-ime-proxy')
    expect(proxies).toHaveLength(2)
    // 不再有单独的 flush 代理：乒乓切换用的是两只对等的框
    expect(harness.editorDom.querySelectorAll('textarea.blind-ime-flush-proxy')).toHaveLength(0)
    for (const el of proxies) {
      expect(el.getAttribute('tabindex')).toBe('-1')
      expect(el.getAttribute('aria-hidden')).toBe('true')
      expect(el.getAttribute('autocomplete')).toBe('off')
      expect(el.getAttribute('autocorrect')).toBe('off')
      expect(el.getAttribute('autocapitalize')).toBe('off')
      expect(el.getAttribute('spellcheck')).toBe('false')
    }
  })

  it('seeds both proxies with the bare sentinel and the caret after it', () => {
    const harness = mount()

    for (const el of harness.allProxies()) {
      expect(el.value).toBe(S)
      expect(el.selectionStart).toBe(S.length)
      expect(el.selectionEnd).toBe(S.length)
    }
    expect(harness.activeIndex()).toBe(0)
  })

  it('pins the native inputarea to inputmode=none and keeps guarding it', async () => {
    const harness = mount()

    expect(harness.inputarea.getAttribute('inputmode')).toBe('none')

    harness.inputarea.setAttribute('inputmode', 'text')
    await tick()

    expect(harness.inputarea.getAttribute('inputmode')).toBe('none')
  })

  it('disposes everything and restores inputmode that never existed', async () => {
    const harness = mount()
    harness.inputarea.addEventListener('inputmode', () => {})

    harness.adapter.dispose()

    expect(harness.editorDom.querySelector('.blind-ime-proxy')).toBeNull()
    expect(harness.editorDom.querySelectorAll('textarea')).toHaveLength(1) // 只剩原生 inputarea
    expect(harness.editorDom.querySelector('.blind-ime-overlay')).toBeNull()
    expect(harness.editorDom.classList.contains('blind-ime-active')).toBe(false)
    expect(harness.inputarea.hasAttribute('inputmode')).toBe(false)

    // 观察者已断开：再改也不会被守回
    harness.inputarea.setAttribute('inputmode', 'text')
    await tick()
    expect(harness.inputarea.getAttribute('inputmode')).toBe('text')
  })

  it('restores a pre-existing inputmode value on dispose', () => {
    const host = document.createElement('div')
    const editorDom = document.createElement('div')
    editorDom.className = 'monaco-editor'
    const inputarea = document.createElement('textarea')
    inputarea.className = 'inputarea'
    inputarea.setAttribute('inputmode', 'search')
    editorDom.appendChild(inputarea)
    host.appendChild(editorDom)
    document.body.appendChild(host)

    const adapter = attachBlindImeAdapter(
      {
        getDomNode: () => editorDom,
        getModel: () => null,
        getSelection: () => null,
        getLayoutInfo: () => ({}),
        trigger: vi.fn(),
      },
      host,
      { monacoApi: { Selection: MockSelection, Range: MockRange } },
    )

    expect(inputarea.getAttribute('inputmode')).toBe('none')
    adapter.dispose()
    expect(inputarea.getAttribute('inputmode')).toBe('search')

    host.remove()
  })
})

describe('attachBlindImeAdapter / focus routing', () => {
  it('hands focus from the native inputarea to the proxy and wakes the overlay', () => {
    const harness = mount()

    harness.inputarea.focus()

    expect(document.activeElement).toBe(proxyOf(harness))
    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(true)
  })

  it('never steals focus from the find widget and turns the overlay off', () => {
    const harness = mount()
    harness.inputarea.focus()
    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(true)

    harness.findInput.focus()

    expect(document.activeElement).toBe(harness.findInput)
    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(false)
  })

  it('focusProxy() refocuses and re-seeds the sentinel', () => {
    const harness = mount()
    harness.proxy.value = 'stray'

    harness.adapter.focusProxy()

    expect(document.activeElement).toBe(harness.proxy)
    expect(harness.proxy.value).toBe(S)
  })
})

describe('attachBlindImeAdapter / blur', () => {
  it('turns the overlay off when the proxy loses focus outside a flush', () => {
    const harness = mount()
    harness.inputarea.focus()
    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(true)

    harness.proxy.blur()

    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(false)
  })

  it('force-flushes a still-composing composition on blur and clears the preview', () => {
    const harness = mount()
    harness.proxy.focus()
    harness.clock.t = 100
    beginComposition(harness, '')
    updateComposition(harness, CJK)
    harness.proxy.value = `${CJK}${S}`
    expect(harness.adapter.isComposing()).toBe(true)

    harness.proxy.blur()

    expect(harness.commandIds()).toContain('type')
    expect(harness.commands.at(-1).payload).toEqual({ text: CJK })
    expect(harness.adapter.isComposing()).toBe(false)
    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(false)

    const ghost = harness.editorDom.querySelector('.blind-ime-ghost')
    expect(ghost.textContent).toBe('')
  })
})

describe('attachBlindImeAdapter / direct typing & backspace', () => {
  it('commits a directly typed character through the type command and re-seeds the sentinel', () => {
    const harness = mount()
    harness.proxy.focus()

    fireInput(harness, { value: `a${S}`, inputType: 'insertText' })

    expect(harness.commandIds()).toEqual(['type'])
    expect(harness.commands[0].payload).toEqual({ text: 'a' })
    expect(harness.proxy.value).toBe(S)
    expect(harness.proxy.selectionStart).toBe(S.length)
    expect(harness.editor.revealPosition).toHaveBeenCalled()
  })

  it('maps sentinel-only backspaces to a single deleteLeft each time', () => {
    const harness = mount()
    harness.proxy.focus()

    fireInput(harness, { value: S1, inputType: 'deleteContentBackward' })
    expect(harness.proxy.value).toBe(S)

    fireInput(harness, { value: '', inputType: 'deleteContentBackward' })

    expect(harness.commandIds()).toEqual(['deleteLeft', 'deleteLeft'])
    expect(harness.commandIds()).not.toContain('type')
    expect(harness.proxy.value).toBe(S)
  })
})

describe('attachBlindImeAdapter / composition lifecycle', () => {
  it('previews only during composition then commits once, deduping the trailing input', () => {
    const harness = mount()
    harness.proxy.focus()
    harness.clock.t = 1000

    beginComposition(harness, '')
    updateComposition(harness, CJK)
    harness.proxy.value = `${CJK}${S}`

    fireInput(harness, { value: `${CJK}${S}`, isComposing: true })

    expect(harness.adapter.isComposing()).toBe(true)
    expect(harness.commandIds()).toEqual([])
    const ghost = harness.editorDom.querySelector('.blind-ime-ghost')
    expect(ghost.textContent).toBe(CJK)
    expect(ghost.style.display).toBe('block')

    endComposition(harness, CJK)

    expect(harness.commandIds()).toEqual(['type'])
    expect(harness.commands[0].payload).toEqual({ text: CJK })
    expect(harness.proxy.value).toBe(S)
    expect(harness.adapter.isComposing()).toBe(false)

    // Firefox 风格：上屏后 5-16ms 追一发 isComposing:false 的 input，内容与刚提交的整词相同
    harness.clock.t = 1010
    fireInput(harness, { value: `${CJK}${S}`, isComposing: false })

    expect(harness.commandIds()).toEqual(['type'])
  })

  it('clears the preview without committing when the composition is cancelled', () => {
    const harness = mount()
    harness.proxy.focus()
    beginComposition(harness, '')
    updateComposition(harness, CJK)
    expect(harness.editorDom.querySelector('.blind-ime-ghost').textContent).toBe(CJK)

    endComposition(harness, '')

    expect(harness.commandIds()).toEqual([])
    expect(harness.editorDom.querySelector('.blind-ime-ghost').textContent).toBe('')
  })
})

describe('attachBlindImeAdapter / paste', () => {
  it('routes a multi-line paste through executeEdits verbatim, not the type command', () => {
    const harness = mount()
    harness.proxy.focus()

    const event = firePaste(harness, 'a\r\nb')

    expect(event.defaultPrevented).toBe(true)
    expect(harness.commandIds()).not.toContain('type')
    expect(harness.editor.pushUndoStop).toHaveBeenCalledTimes(2)
    expect(harness.editor.executeEdits).toHaveBeenCalledTimes(1)

    const [source, edits, cursorState] = harness.editor.executeEdits.mock.calls[0]
    expect(source).toBe('blind-ime-verbatim')
    expect(edits).toHaveLength(1)
    expect(edits[0].text).toBe('a\nb')
    expect(cursorState[0]).toEqual(
      expect.objectContaining({ startLineNumber: 2, startColumn: 2, endLineNumber: 2, endColumn: 2 }),
    )
    expect(harness.editor.revealPosition).toHaveBeenCalledWith({ lineNumber: 2, column: 2 })
    expect(harness.proxy.value).toBe(S)
  })

  it('ignores an empty paste and still re-seeds the sentinel', () => {
    const harness = mount()
    harness.proxy.focus()

    firePaste(harness, '')

    expect(harness.editor.executeEdits).not.toHaveBeenCalled()
    expect(harness.proxy.value).toBe(S)
  })
})

describe('attachBlindImeAdapter / physical keyboard forwarding', () => {
  it('forwards arrow keys with and without shift', () => {
    const harness = mount()
    harness.proxy.focus()

    const right = fireKeydown(harness, { key: 'ArrowRight' })
    const leftShift = fireKeydown(harness, { key: 'ArrowLeft', shiftKey: true })
    const up = fireKeydown(harness, { key: 'ArrowUp' })
    const downSelect = fireKeydown(harness, { key: 'ArrowDown', shiftKey: true })

    expect(right.defaultPrevented).toBe(true)
    expect(leftShift.defaultPrevented).toBe(true)
    expect(up.defaultPrevented).toBe(true)
    expect(downSelect.defaultPrevented).toBe(true)
    expect(harness.commandIds()).toEqual([
      'cursorRight',
      'cursorLeftSelect',
      'cursorUp',
      'cursorDownSelect',
    ])
  })

  it('forwards Tab, Delete and Home/End', () => {
    const harness = mount()
    harness.proxy.focus()

    fireKeydown(harness, { key: 'Tab' })
    fireKeydown(harness, { key: 'Tab', shiftKey: true })
    fireKeydown(harness, { key: 'Delete' })
    fireKeydown(harness, { key: 'Home' })

    expect(harness.commandIds()).toEqual(['tab', 'outdent', 'deleteRight', 'cursorHome'])
  })

  it('forwards undo/redo/select-all accelerators', () => {
    const harness = mount()
    harness.proxy.focus()

    fireKeydown(harness, { key: 'z', ctrlKey: true })
    fireKeydown(harness, { key: 'z', ctrlKey: true, shiftKey: true })
    fireKeydown(harness, { key: 'y', metaKey: true })
    fireKeydown(harness, { key: 'a', ctrlKey: true })

    expect(harness.commandIds()).toEqual(['undo', 'redo', 'redo', 'editor.action.selectAll'])
  })

  it('copies and cuts the current selection through the clipboard', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const harness = mount()
    harness.proxy.focus()
    harness.setSelection(1, 2, 1, 5, 'abc')

    fireKeydown(harness, { key: 'c', ctrlKey: true })
    expect(writeText).toHaveBeenCalledWith('abc')
    expect(harness.commandIds()).toEqual([])

    fireKeydown(harness, { key: 'x', ctrlKey: true })
    expect(writeText).toHaveBeenCalledTimes(2)
    expect(harness.commandIds()).toEqual(['deleteLeft'])
  })

  it('never blocks Backspace or Enter so Android does not double-delete or double-break', () => {
    const harness = mount()
    harness.proxy.focus()

    const backspace = fireKeydown(harness, { key: 'Backspace' })
    const enter = fireKeydown(harness, { key: 'Enter' })
    const printable = fireKeydown(harness, { key: 'a' })

    expect(backspace.defaultPrevented).toBe(false)
    expect(enter.defaultPrevented).toBe(false)
    expect(printable.defaultPrevented).toBe(false)
    expect(harness.commandIds()).toEqual([])
  })

  it('ignores keydown entirely while the IME is composing', () => {
    const harness = mount()
    harness.proxy.focus()
    beginComposition(harness, '')

    const arrow = fireKeydown(harness, { key: 'ArrowRight' })
    const keyCode229 = fireKeydown(harness, { key: 'a', keyCode: 229 })

    expect(arrow.defaultPrevented).toBe(false)
    expect(keyCode229.defaultPrevented).toBe(false)
    expect(harness.commandIds()).toEqual([])
  })
})

/** 假的诊断黑匣子：只记调用，不建 DOM */
function createFakeBlackbox() {
  const events = []
  const box = {
    events,
    surface: 'unknown',
    disposed: 0,
    record(entry) {
      events.push(entry)
    },
    setSurface(next) {
      box.surface = next
    },
    dispose() {
      box.disposed += 1
    },
  }
  return box
}

function typesOf(box) {
  return box.events.map((e) => e.type)
}

function lastEvent(box) {
  return box.events[box.events.length - 1]
}

describe('attachBlindImeAdapter / diagnostics', () => {
  it('announces the blind proxy surface and records a ready entry carrying the sentinel length', () => {
    const blackbox = createFakeBlackbox()
    mount({ extraDeps: { blackbox } })

    expect(blackbox.surface).toBe('blind-ime-proxy')
    expect(blackbox.events).toHaveLength(1)
    expect(blackbox.events[0]).toMatchObject({ type: 'ready', channel: 'blind-ime-proxy' })
    // 底部面板第一行就得能读出「走的盲写通道、哨兵几个字符」
    expect(blackbox.events[0].reason).toBe('surface=blind-ime-proxy sentinelLen=2')
  })

  it('records one skeleton entry per input event with the decision and the pre-decision proxy length', () => {
    const blackbox = createFakeBlackbox()
    const harness = mount({ extraDeps: { blackbox } })
    harness.proxy.focus()

    fireInput(harness, { value: `a${S}`, inputType: 'insertText' })

    const entry = lastEvent(blackbox)
    expect(entry).toMatchObject({
      type: 'input',
      inputType: 'insertText',
      decision: 'commit',
      channel: 'blind-ime-proxy',
    })
    // 记录发生在执行决策之前：长度是产生这条决策的那一份内容（'a' + 2 个哨兵）
    expect(entry.taLen).toBe(3)
  })

  it('records compositionstart / compositionupdate / compositionend with preview then commit', () => {
    const blackbox = createFakeBlackbox()
    const harness = mount({ extraDeps: { blackbox } })
    harness.proxy.focus()

    beginComposition(harness, '')
    updateComposition(harness, CJK)
    endComposition(harness, CJK)

    expect(typesOf(blackbox)).toEqual([
      'ready',
      'compositionstart',
      'compositionupdate',
      'compositionend',
    ])
    expect(blackbox.events[1].decision).toBe('preview')
    expect(blackbox.events[3].decision).toBe('commit')
  })

  it('never stores code text inside the diagnostic entries', () => {
    const blackbox = createFakeBlackbox()
    const harness = mount({ extraDeps: { blackbox } })
    harness.proxy.focus()

    fireInput(harness, { value: `secretIdentifier${S}`, inputType: 'insertText' })
    firePaste(harness, 'line1\nline2')

    const dump = JSON.stringify(blackbox.events)
    expect(dump).not.toContain('secretIdentifier')
    expect(dump).not.toContain('line1')
    expect(dump).not.toContain('line2')
    for (const entry of blackbox.events) expect(entry.data).toBeUndefined()
  })

  it('records focus-redirect when the native inputarea is focused', () => {
    const blackbox = createFakeBlackbox()
    const harness = mount({ extraDeps: { blackbox } })

    harness.inputarea.focus()

    const entry = blackbox.events.find((e) => e.type === 'focus-redirect')
    expect(entry).toMatchObject({ decision: 'focus', reason: 'inputarea' })
  })

  it('records flush-start then flush-done with the swap reason', async () => {
    const blackbox = createFakeBlackbox()
    const harness = mount({ extraDeps: { blackbox } })
    harness.proxy.focus()
    beginComposition(harness, '')
    updateComposition(harness, CJK)
    harness.proxy.value = `${CJK}${S}`

    await harness.adapter.flushComposition()

    expect(typesOf(blackbox)).toEqual([
      'ready',
      'compositionstart',
      'compositionupdate',
      'flush-start',
      'flush-done',
    ])
    // 乒乓切焦是同步的：结完账立刻换框，不存在等 60ms 的超时分支
    expect(blackbox.events.at(-1)).toMatchObject({ decision: 'flushed', reason: 'flush' })
  })

  it('carries pos / taSel / dataLen without ever leaking the text', () => {
    const blackbox = createFakeBlackbox()
    const harness = mount({ extraDeps: { blackbox } })
    harness.proxy.focus()
    harness.setSelection(3, 5)

    fireInput(harness, { value: `ab${S}`, inputType: 'insertText' })

    const entry = lastEvent(blackbox)
    expect(entry.pos).toEqual([3, 5])
    // taSel 是记录那一刻代理框的真实选区：'ab' + 2 个哨兵 = 长度 4，光标在末尾
    expect(entry.taSel).toEqual([4, 4])
    expect(entry.dataLen).toBe(0)
    expect(JSON.stringify(blackbox.events)).not.toContain('ab')
  })

  it('disposes a blackbox it owns', () => {
    const blackbox = createFakeBlackbox()
    const harness = mount({ extraDeps: { blackbox, ownsBlackbox: true } })

    harness.adapter.dispose()

    expect(blackbox.disposed).toBe(1)
  })

  it('leaves a borrowed blackbox alone', () => {
    const blackbox = createFakeBlackbox()
    const harness = mount({ extraDeps: { blackbox } })

    harness.adapter.dispose()

    expect(blackbox.disposed).toBe(0)
  })
})

describe('attachBlindImeAdapter / flushComposition (ping-pong)', () => {
  it('resolves false when nothing is composing', async () => {
    const harness = mount()

    await expect(harness.adapter.flushComposition()).resolves.toBe(false)
  })

  it('commits at the old cursor and hands focus one-way to the standby proxy', async () => {
    const harness = mount()
    const [proxyA, proxyB] = harness.allProxies()
    const focusLog = []
    proxyA.addEventListener('focus', () => focusLog.push('a'))
    proxyB.addEventListener('focus', () => focusLog.push('b'))

    harness.proxy.focus()
    focusLog.length = 0
    beginComposition(harness, '')
    updateComposition(harness, CJK)
    harness.proxy.value = `${CJK}${S}`

    const pending = harness.adapter.flushComposition()

    // 单向交接：只走到 B，A 绝不回弹（回弹会让安卓复用同一个 InputConnection）
    expect(focusLog).toEqual(['b'])
    expect(document.activeElement).toBe(proxyB)
    // 交接期间的 blur 被 swallowing：覆盖层全程不熄
    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(true)
    // 词已经在同一个 tick 里落到 Model，不再等 compositionend
    expect(harness.commandIds()).toEqual(['type'])
    expect(harness.commands.at(-1).payload).toEqual({ text: CJK })
    expect(harness.adapter.isComposing()).toBe(false)

    await expect(pending).resolves.toBe(true)
    // 旧框被抹回纯哨兵，退役后迟到的 compositionend / input 一律丢弃
    expect(proxyA.value).toBe(S)
    await pending
    // 退役的 A 迟到的 compositionend / input：必须被门卫丢掉，绝不二次写进 Model
    proxyA.value = `${CJK}${S}`
    proxyA.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: CJK }))
    proxyA.dispatchEvent(new Event('input', { bubbles: true }))
    expect(harness.commandIds()).toEqual(['type'])
  })

  it('keeps the new proxy clean and active across repeated flushes', async () => {
    const harness = mount()

    harness.proxy.focus()
    beginComposition(harness, '')
    updateComposition(harness, CJK)
    harness.proxy.value = `${CJK}${S}`
    await harness.adapter.flushComposition()
    const firstTarget = harness.proxy

    beginComposition(harness, '')
    updateComposition(harness, CJK2)
    harness.proxy.value = `${CJK2}${S}`
    await harness.adapter.flushComposition()

    expect(harness.proxy).not.toBe(firstTarget)
    expect(firstTarget.value).toBe(S)
    expect(harness.proxy.value).toBe(S)
    expect(harness.commands.map((c) => c.payload)).toEqual([{ text: CJK }, { text: CJK2 }])
  })

  it('resolves false on the second call because nothing is composing anymore', async () => {
    const harness = mount()
    harness.proxy.focus()
    beginComposition(harness, '')
    updateComposition(harness, CJK)
    harness.proxy.value = `${CJK}${S}`

    const first = await harness.adapter.flushComposition()
    const second = await harness.adapter.flushComposition()

    expect(first).toBe(true)
    expect(second).toBe(false)
    // 结账是同步的，第二次调用时已经不需要再写一遍
    expect(harness.commandIds()).toEqual(['type'])
  })
})

describe('attachBlindImeAdapter / cursor movement settles the composition', () => {
  it('commits on capture-phase pointerdown and clears the ghost before Monaco moves the caret', () => {
    const harness = mount()
    harness.proxy.focus()
    beginComposition(harness, '')
    updateComposition(harness, CJK)
    harness.proxy.value = `${CJK}${S}`

    const ghostBefore = harness.editorDom.querySelector('.blind-ime-ghost')
    expect(ghostBefore.textContent).toBe(CJK)

    harness.editorDom.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }))

    expect(harness.commands.at(-1).payload).toEqual({ text: CJK })
    expect(harness.editorDom.querySelector('.blind-ime-ghost').textContent).toBe('')
    expect(harness.adapter.isComposing()).toBe(false)
    expect(harness.activeIndex()).toBe(1)
  })

  it('never settles when the pointerdown lands on a passthrough widget', () => {
    const harness = mount()
    harness.proxy.focus()
    beginComposition(harness, '')
    updateComposition(harness, CJK)

    harness.findInput.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }))

    expect(harness.commandIds()).toEqual([])
    expect(harness.adapter.isComposing()).toBe(true)
  })

  it('also settles when something else moves the cursor while composing', () => {
    const harness = mount()
    harness.proxy.focus()
    beginComposition(harness, '')
    updateComposition(harness, CJK)
    harness.proxy.value = `${CJK}${S}`

    harness.emitCursorChange({ lineNumber: 7, column: 3 })

    // 兜底回调说明光标已经被挪走了：这时**不能**用 type（会写到新光标处），
    // 词必须回到组字锚点落盘
    expect(harness.commandIds()).not.toContain('type')
    const [source, edits] = harness.editor.executeEdits.mock.calls.at(-1)
    expect(source).toBe('blind-ime-anchor-flush')
    expect(edits[0].text).toBe(CJK)
    expect(edits[0].range).toMatchObject({ startLineNumber: 1, startColumn: 1 })
    expect(harness.editorDom.querySelector('.blind-ime-ghost').textContent).toBe('')
    expect(harness.adapter.isComposing()).toBe(false)
  })

  it('ignores the cursor changes caused by its own edits', () => {
    const harness = mount()
    harness.proxy.focus()
    beginComposition(harness, '')
    updateComposition(harness, CJK)
    harness.proxy.value = `${CJK}${S}`

    // 结账动作会自己触发 cursor 变化（applyDecision 里 runEdit 包住），不能因此再结一次
    harness.adapter.flushComposition()

    expect(harness.commandIds()).toEqual(['type'])
  })
})

describe('attachBlindImeAdapter / editor DOM node arrives late', () => {
  it('mounts on the host instead of throwing when getDomNode() is null', () => {
    const harness = mount({ domNodeInitiallyNull: true })

    // 代理框挂在 host 上（.monaco-editor 此时还不存在）
    expect(harness.host.querySelector('textarea.blind-ime-proxy')).toBeTruthy()
    expect(harness.host.querySelectorAll('textarea.blind-ime-proxy')).toHaveLength(2)
    expect(harness.host.querySelector('.blind-ime-overlay')).toBeTruthy()
    expect(harness.host.classList.contains('blind-ime-active')).toBe(true)
    // 整个适配器是可用的，不是抛错后的半成品
    expect(harness.adapter.isComposing()).toBe(false)
    expect(typeof harness.adapter.flushComposition).toBe('function')
  })

  it('moves the overlay and the state classes onto the real node once it appears', () => {
    const harness = mount({ domNodeInitiallyNull: true })

    harness.revealDomNode()
    harness.adapter.focusProxy()

    // 代理框必须跟着搬进真正的 .monaco-editor：App.vue 判「焦点在编辑器里」用的是
    // document.activeElement.closest('.monaco-editor')，留在 host 里就会一直判 false，
    // 触屏快捷栏（摇杆 / 符号键）整条都不渲染。
    const proxy = harness.editorDom.querySelector('textarea.blind-ime-proxy')
    expect(proxy).toBeTruthy()
    expect(proxy.closest('.monaco-editor')).toBe(harness.editorDom)
    expect(document.activeElement).toBe(proxy)

    const overlayEl = harness.editorDom.querySelector('.blind-ime-overlay')
    expect(overlayEl).toBeTruthy()
    expect(overlayEl.parentNode).toBe(harness.editorDom)
    expect(harness.editorDom.classList.contains('blind-ime-active')).toBe(true)
    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(true)
    expect(harness.host.classList.contains('blind-ime-active')).toBe(false)
  })

  it('keeps typing intact after the proxies are re-homed onto the late .monaco-editor', () => {
    const harness = mount({ domNodeInitiallyNull: true })

    harness.revealDomNode()
    harness.adapter.focusProxy()
    // 搬家会挤出一发 blur（rehoming 门卫吞掉），焦点必须还在这只框上，覆盖层不熄
    expect(document.activeElement).toBe(harness.proxy)
    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(true)

    fireInput(harness, { value: `a${S}`, inputType: 'insertText' })

    expect(harness.commandIds()).toEqual(['type'])
    expect(harness.commands[0].payload).toEqual({ text: 'a' })
    expect(harness.proxy.value).toBe(S)
    expect(harness.proxy.closest('.monaco-editor')).toBe(harness.editorDom)
  })
})

describe('attachBlindImeAdapter / native inputarea gets rebuilt by Monaco', () => {
  it('re-pins inputmode on the replacement node and still redirects focus from it', async () => {
    const harness = mount()

    // Monaco 在挂 model / 重算布局时会把这个 textarea 整个换掉（真机上实测过）
    harness.inputarea.remove()
    const fresh = document.createElement('textarea')
    fresh.className = 'inputarea'
    harness.editorDom.appendChild(fresh)

    await new Promise((resolve) => setTimeout(resolve, 0))

    // 新节点一出生就被钉回 none（childList + subtree 守住了）
    expect(fresh.getAttribute('inputmode')).toBe('none')

    fresh.focus()
    expect(document.activeElement).toBe(harness.proxy)
    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(true)
  })
})

describe('attachBlindImeAdapter / composition anchor holds the old caret', () => {
  it('flushes at the anchor when the caret has already jumped to another line', () => {
    const harness = mount()
    harness.proxy.focus()
    harness.clock.t = 100
    harness.setSelection(1, 5)
    beginComposition(harness, '')
    updateComposition(harness, CJK)
    harness.proxy.value = `${CJK}${S}`

    // 兜底回调被调用时光标**已经**在 (3,1) 了 —— 这正是漏洞 1 的现场
    harness.setSelection(3, 1)
    harness.emitCursorChange({ lineNumber: 3, column: 1 })

    expect(harness.commandIds()).not.toContain('type')
    const [source, edits, cursorState] = harness.editor.executeEdits.mock.calls.at(-1)
    expect(source).toBe('blind-ime-anchor-flush')
    expect(edits).toHaveLength(1)
    expect(edits[0].text).toBe(CJK)
    expect(edits[0].range).toMatchObject({
      startLineNumber: 1,
      startColumn: 5,
      endLineNumber: 1,
      endColumn: 5,
    })
    // 用户的移动意图保留：锚点在别的行，插入不改变新光标的列
    expect(cursorState[0]).toMatchObject({ startLineNumber: 3, startColumn: 1 })
    expect(harness.editor.pushUndoStop).toHaveBeenCalledTimes(2)
    expect(harness.editorDom.querySelector('.blind-ime-ghost').textContent).toBe('')
    expect(harness.adapter.isComposing()).toBe(false)
    // 预编辑串没有跟着光标跑；代理框回到纯哨兵
    expect(harness.proxy.value).toBe(S)
    expect(harness.activeIndex()).toBe(1)
  })

  it('shifts the new caret by the inserted length when it stayed on the same line', () => {
    const harness = mount()
    harness.proxy.focus()
    harness.clock.t = 100
    harness.setSelection(1, 2)
    beginComposition(harness, '')
    updateComposition(harness, CJK)
    harness.proxy.value = `${CJK}${S}`

    harness.setSelection(1, 6)
    harness.emitCursorChange({ lineNumber: 1, column: 6 })

    const [source, edits, cursorState] = harness.editor.executeEdits.mock.calls.at(-1)
    expect(source).toBe('blind-ime-anchor-flush')
    expect(edits[0].text).toBe(CJK)
    expect(edits[0].range).toMatchObject({ startLineNumber: 1, startColumn: 2 })
    // 同行后移：右侧被推后 2 列（`CJK` 两个汉字），光标也得跟着右移
    expect(cursorState[0]).toMatchObject({ startLineNumber: 1, startColumn: 8 })
  })

  it('falls back to a plain commit when the model was swapped under the anchor', () => {
    const harness = mount()
    harness.proxy.focus()
    harness.clock.t = 100
    harness.setSelection(1, 2)
    beginComposition(harness, '')
    updateComposition(harness, CJK)
    harness.proxy.value = `${CJK}${S}`

    // 切文件：锚点属于旧 model，行号列号不再有意义
    harness.editor.getModel = () => ({ getValueInRange: () => '' })
    harness.emitCursorChange({ lineNumber: 1, column: 2 })

    expect(harness.editor.executeEdits).not.toHaveBeenCalled()
    expect(harness.commandIds()).toEqual(['type'])
    expect(harness.commands.at(-1).payload).toEqual({ text: CJK })
  })

  it('drops the anchor once the composition is committed normally', () => {
    const harness = mount()
    harness.proxy.focus()
    harness.setSelection(2, 4)
    beginComposition(harness, '')
    updateComposition(harness, 'ok')
    endComposition(harness, 'ok')

    // 组字已结清：再来的 cursor 变化绝不能拿旧锚点写一次
    harness.setSelection(5, 1)
    harness.emitCursorChange({ lineNumber: 5, column: 1 })

    expect(harness.editor.executeEdits).not.toHaveBeenCalled()
    expect(harness.commandIds()).toEqual(['type'])
  })
})

describe('attachBlindImeAdapter / swap order & echo shield', () => {
  it('blurs the retiring proxy before focusing the standby one and keeps the overlay lit', async () => {
    const harness = mount()
    const [proxyA, proxyB] = harness.allProxies()
    const order = []
    proxyA.addEventListener('blur', () => order.push('blur'))
    proxyB.addEventListener('focus', () => order.push('focus'))

    harness.proxy.focus()
    expect(document.activeElement).toBe(proxyA)
    beginComposition(harness, '')
    updateComposition(harness, CJK)
    harness.proxy.value = `${CJK}${S}`

    await harness.adapter.flushComposition()

    // 先显式 blur 旧框，再 focus 新框：顺序反了安卓会合并焦点变更、旧连接不断
    expect(order).toEqual(['blur', 'focus'])
    expect(document.activeElement).toBe(proxyB)
    // 交接期间的 blur 被吞：覆盖层全程不熄
    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(true)
    expect(harness.commands.map((c) => c.payload)).toEqual([{ text: CJK }])
  })

  /** 组字 "ios" → flushComposition → 焦点落在 proxyB，回声指纹 = CJK */
  async function flushIos(text = CJK, t = 1000) {
    const blackbox = createFakeBlackbox()
    const harness = mount({ extraDeps: { blackbox } })
    harness.proxy.focus()
    harness.clock.t = t
    beginComposition(harness, '')
    updateComposition(harness, text)
    harness.proxy.value = `${text}${S}`
    await harness.adapter.flushComposition()
    return { harness, blackbox }
  }

  it('silently drops an exact echo of the flushed word arriving in the new proxy', async () => {
    const { harness, blackbox } = await flushIos()
    expect(harness.commands.map((c) => c.payload)).toEqual([{ text: CJK }])
    const survivor = harness.proxy

    harness.clock.t = 1050
    // 旧 InputConnection 把整词回吐进新活跃框：门卫拦不住（target 就是新框）
    updateComposition(harness, CJK)

    expect(harness.adapter.isComposing()).toBe(false)
    expect(harness.editorDom.querySelector('.blind-ime-ghost').textContent).toBe('')
    expect(harness.commands.map((c) => c.payload)).toEqual([{ text: CJK }])
    expect(survivor.value).toBe(S)

    // input 形态的整词回声同样被吞
    fireInput(harness, { value: `${CJK}${S}`, inputType: 'insertText' })
    expect(harness.commands.map((c) => c.payload)).toEqual([{ text: CJK }])

    const drops = blackbox.events.filter((e) => e.type === 'swap-echo-dropped')
    expect(drops.length).toBeGreaterThanOrEqual(2)
    expect(drops.every((e) => e.reason === 'exact')).toBe(true)
  })

  it('keeps only the new characters when the echo is glued to the flushed word', async () => {
    const { harness, blackbox } = await flushIos()

    harness.clock.t = 1050
    // CJK + 刚敲的 ';'：整份相等接不住，前缀必须剥掉
    fireInput(harness, { value: `${CJK};${S}`, inputType: 'insertText' })

    expect(harness.commands.map((c) => c.payload)).toEqual([{ text: CJK }, { text: ';' }])
    expect(harness.proxy.value).toBe(S)
    expect(
      blackbox.events.some((e) => e.type === 'swap-echo-dropped' && e.reason === 'prefix'),
    ).toBe(true)
  })

  it('lets the same word through once the 180ms window has passed', async () => {
    const { harness } = await flushIos()

    harness.clock.t = 1181 // 1000 + 180 之后
    fireInput(harness, { value: `${CJK}${S}`, inputType: 'insertText' })

    expect(harness.commands.map((c) => c.payload)).toEqual([{ text: CJK }, { text: CJK }])
  })

  it('never leaves the engine stuck in composing when the echo burst opens with an empty start', async () => {
    const { harness } = await flushIos()
    const survivor = harness.proxy

    harness.clock.t = 1050
    // 回吐三连的第一发是 data 为空的 compositionstart：它被放行，引擎因此进入组字态
    beginComposition(harness, '')
    expect(harness.adapter.isComposing()).toBe(true)

    // 紧跟的整词回声被盾丢弃；若不同步清引擎，composing 就永远卡在 true 上
    updateComposition(harness, CJK)
    endComposition(harness, CJK)

    expect(harness.adapter.isComposing()).toBe(false)
    expect(harness.commands.map((c) => c.payload)).toEqual([{ text: CJK }])
    expect(survivor.value).toBe(S)
    expect(harness.editorDom.querySelector('.blind-ime-ghost').textContent).toBe('')

    // 紧接着真敲一个新词：必须正常上屏，而不是停在预览态
    harness.clock.t = 1200
    beginComposition(harness, '')
    updateComposition(harness, CJK2)
    endComposition(harness, CJK2)

    expect(harness.commands.map((c) => c.payload)).toEqual([{ text: CJK }, { text: CJK2 }])
    expect(harness.adapter.isComposing()).toBe(false)
  })

  it('commits the glued suffix even when an empty echo start already put the engine into composing', async () => {
    const { harness } = await flushIos()
    harness.clock.t = 1050

    beginComposition(harness, '')
    expect(harness.adapter.isComposing()).toBe(true)

    // 黏连回声：剥完前缀只剩 ';'，残留的 composing 会把它拦成 preview（只挂 ghost 不上屏）
    fireInput(harness, { value: `${CJK};${S}`, inputType: 'insertText', isComposing: false })

    expect(harness.commands.map((c) => c.payload)).toEqual([{ text: CJK }, { text: ';' }])
    expect(harness.adapter.isComposing()).toBe(false)
    expect(harness.editorDom.querySelector('.blind-ime-ghost').textContent).toBe('')
  })
})

describe('attachBlindImeAdapter / text-focus bridge keeps host integrations alive', () => {
  it('reports text focus while one of our proxies holds the caret', () => {
    const harness = mount()

    // 焦点还在别处：Monaco 自己那颗 textarea 没焦点，就该老实报 false
    expect(harness.editor.hasTextFocus()).toBe(false)

    harness.proxy.focus()
    expect(harness.editor.hasTextFocus()).toBe(true)

    harness.proxy.blur()
    expect(harness.editor.hasTextFocus()).toBe(false)
  })

  it('still honours the editor when Monaco reports focus on its own', () => {
    const harness = mount({ textFocusSelf: true })

    // 没有任何代理框持焦，但 Monaco 自己说「我在焦点上」：桥接不能把真话改成假话
    harness.proxy.blur()
    expect(document.activeElement).not.toBe(harness.proxy)
    expect(harness.editor.hasTextFocus()).toBe(true)
  })

  it('gives the original hasTextFocus back on dispose', () => {
    const harness = mount()

    harness.proxy.focus()
    expect(harness.editor.hasTextFocus()).toBe(true)

    harness.adapter.dispose()

    // 桥接是实例自有属性，拆卸后必须回到原型 / 原值上：焦点仍在代理框，但不再冒充文本焦点
    expect(harness.editor.hasTextFocus()).toBe(false)
    expect(harness.proxy.focus).toBeTypeOf('function')
  })
})

describe('attachBlindImeAdapter / default sentinel on the ready line', () => {
  it('seeds both proxies with the default sentinel and reports its length', () => {
    const blackbox = createFakeBlackbox()
    const harness = mount({ extraDeps: { blackbox } })

    expect(harness.allProxies().map((el) => el.value)).toEqual([S, S])
    expect(blackbox.events[0].reason).toBe('surface=blind-ime-proxy sentinelLen=2')
    // 浮层行只在不显示 act 时才回退到 reason：ready 必须走 noop 才能让这一行上屏
    expect(blackbox.events[0].decision).toBe('noop')
  })

  it('keeps one proxy for consecutive commits — a commit alone never swaps focus', () => {
    const harness = mount()
    harness.proxy.focus()
    const index = harness.activeIndex()

    fireInput(harness, { value: `${S}l`, inputType: 'insertText' })
    harness.clock.t = 20
    fireInput(harness, { value: `${S}l`, inputType: 'insertText' })

    expect(harness.commands.map((c) => c.payload)).toEqual([{ text: 'l' }, { text: 'l' }])
    expect(harness.activeIndex()).toBe(index)
  })
})

describe('attachBlindImeAdapter / ascii composition leak', () => {
  it('kills an ascii-only composition preview immediately: commits, clears the ghost and swaps', () => {
    const harness = mount()
    harness.proxy.focus()
    harness.clock.t = 500
    const indexBefore = harness.activeIndex()

    beginComposition(harness, '')
    updateComposition(harness, 'io')

    // 漏网词必须已经在 Model 里，而不是停在 ghost
    expect(harness.commands.map((c) => c.payload)).toEqual([{ text: 'io' }])
    expect(harness.editorDom.querySelector('.blind-ime-ghost').textContent).toBe('')
    expect(harness.adapter.isComposing()).toBe(false)
    expect(harness.activeIndex()).not.toBe(indexBefore)
    // 切框后两只框都在纯哨兵态
    expect(harness.allProxies().map((el) => el.value)).toEqual([S, S])
  })

  it('drops the ascii echo the old InputConnection spits back within the swap window', () => {
    const harness = mount()
    harness.proxy.focus()
    harness.clock.t = 500

    beginComposition(harness, '')
    updateComposition(harness, 'io')
    const flushed = harness.commands.length
    expect(flushed).toBe(1)

    // 50ms 后旧连接把同一个词回吐进新活跃框：回声盾必须靠 lastSwapFlush 拦掉
    harness.clock.t = 550
    updateComposition(harness, 'io')

    expect(harness.commands).toHaveLength(flushed)
    expect(harness.editorDom.querySelector('.blind-ime-ghost').textContent).toBe('')
    expect(harness.adapter.isComposing()).toBe(false)
  })

  it('leaves a non-ascii composition in preview and never swaps', () => {
    const harness = mount()
    harness.proxy.focus()
    const indexBefore = harness.activeIndex()

    beginComposition(harness, '')
    updateComposition(harness, CJK)

    expect(harness.commands).toHaveLength(0)
    expect(harness.adapter.isComposing()).toBe(true)
    expect(harness.activeIndex()).toBe(indexBefore)
    expect(harness.editorDom.querySelector('.blind-ime-ghost').textContent).toBe(CJK)
  })

  it('never swaps on an empty composition start', () => {
    const harness = mount()
    harness.proxy.focus()
    const indexBefore = harness.activeIndex()

    beginComposition(harness, '')

    expect(harness.commands).toHaveLength(0)
    expect(harness.activeIndex()).toBe(indexBefore)
  })

  it('records the leak kill on the flush-done line so the blackbox names the path', () => {
    const blackbox = createFakeBlackbox()
    const harness = mount({ extraDeps: { blackbox } })
    harness.proxy.focus()

    beginComposition(harness, '')
    updateComposition(harness, 'io')

    const done = blackbox.events.at(-1)
    expect(done).toMatchObject({ type: 'flush-done', reason: 'ascii-composition-leak' })
  })
})
