// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectInputCompatCapabilities } from '../capabilities.js'
import { attachMonacoInputCompat } from '../domAdapter.js'

const TABLET_CAPS = detectInputCompatCapabilities({
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:158.0) Gecko/20100101 Firefox/158.0',
  maxTouchPoints: 5,
  search: '',
  hasEditContext: false,
})

const ANDROID_CAPS = detectInputCompatCapabilities({
  userAgent: 'Mozilla/5.0 (Android 15; Mobile; rv:136.0) Gecko/136.0 Firefox/136.0',
  maxTouchPoints: 5,
  search: '',
  hasEditContext: false,
})

function createMockMonacoApi() {
  class MockRange {
    constructor(startLineNumber, startColumn, endLineNumber, endColumn) {
      this.startLineNumber = startLineNumber
      this.startColumn = startColumn
      this.endLineNumber = endLineNumber
      this.endColumn = endColumn
    }
  }
  class MockSelection extends MockRange {
    isEmpty() {
      return this.startLineNumber === this.endLineNumber && this.startColumn === this.endColumn
    }
    getStartPosition() {
      return { lineNumber: this.startLineNumber, column: this.startColumn }
    }
  }
  return {
    Range: MockRange,
    Selection: MockSelection,
    editor: { EditorOption: { readOnly: 104 } },
  }
}

function createEditorHarness(initialLines = ['line1', 'line2', '']) {
  const monacoApi = createMockMonacoApi()
  const host = document.createElement('div')
  const editorDom = document.createElement('div')
  editorDom.className = 'monaco-editor'

  const createInputArea = () => {
    const ta = document.createElement('textarea')
    ta.className = 'inputarea'
    editorDom.appendChild(ta)
    return ta
  }

  let inputarea = createInputArea()
  const findWidget = document.createElement('div')
  findWidget.className = 'find-widget visible'
  const findInput = document.createElement('textarea')
  findInput.className = 'input'
  findWidget.appendChild(findInput)
  editorDom.appendChild(findWidget)
  host.appendChild(editorDom)
  document.body.appendChild(host)

  const listeners = {
    focus: new Set(),
    blur: new Set(),
    model: new Set(),
    content: new Set(),
    cursor: new Set(),
  }

  let readOnly = false
  let lines = [...initialLines]
  let selection = new monacoApi.Selection(3, 1, 3, 1)
  const executeEdits = vi.fn()
  const pushUndoStop = vi.fn()
  const revealPosition = vi.fn()

  const model = {
    getLineMaxColumn: (lineNumber) => (lines[lineNumber - 1]?.length ?? 0) + 1,
  }

  const sub = (set) => (cb) => {
    set.add(cb)
    return { dispose: () => set.delete(cb) }
  }

  const editor = {
    getDomNode: () => editorDom,
    getModel: () => model,
    getSelection: () => selection,
    getSelections: () => [selection],
    getPosition: () => selection.getStartPosition(),
    hasTextFocus: () => document.activeElement === inputarea,
    getOption: (id) => (id === 104 ? readOnly : false),
    executeEdits,
    pushUndoStop,
    revealPosition,
    onDidFocusEditorText: sub(listeners.focus),
    onDidBlurEditorText: sub(listeners.blur),
    onDidChangeModel: sub(listeners.model),
    onDidChangeModelContent: sub(listeners.content),
    onDidChangeCursorPosition: sub(listeners.cursor),
  }

  return {
    monacoApi,
    host,
    editorDom,
    editor,
    findInput,
    getInputArea: () => inputarea,
    setReadOnly: (val) => {
      readOnly = val
    },
    setSelection: (sLine, sCol, eLine = sLine, eCol = sCol) => {
      selection = new monacoApi.Selection(sLine, sCol, eLine, eCol)
    },
    rebuildInputArea: () => {
      inputarea.remove()
      inputarea = createInputArea()
      for (const cb of listeners.model) cb()
      return inputarea
    },
    cleanup: () => {
      host.remove()
    },
  }
}

function makeBeforeInput(props) {
  const ev = new Event('beforeinput', { bubbles: true, cancelable: props.cancelable ?? true })
  Object.defineProperty(ev, 'inputType', { value: props.inputType })
  Object.defineProperty(ev, 'data', { value: props.data ?? null })
  Object.defineProperty(ev, 'isComposing', { value: props.isComposing ?? false })
  return ev
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('domAdapter — jsdom integration & fail-safe isolation', () => {
  it('1. completely isolates Find Widget textarea from paste, backspace, and composition hooks', () => {
    const h = createEditorHarness()
    const dispose = attachMonacoInputCompat(h.editor, h.host, TABLET_CAPS, { monacoApi: h.monacoApi })

    const pasteEv = makeBeforeInput({ inputType: 'insertText', data: 'foo\nbar', cancelable: true })
    h.findInput.dispatchEvent(pasteEv)
    expect(pasteEv.defaultPrevented).toBe(false)

    const bsEv = makeBeforeInput({ inputType: 'deleteContentBackward', cancelable: true })
    h.findInput.dispatchEvent(bsEv)
    expect(bsEv.defaultPrevented).toBe(false)

    expect(h.editor.executeEdits).not.toHaveBeenCalled()
    dispose()
    h.cleanup()
  })

  it('2. survives Monaco setModel() destroying and recreating textarea.inputarea', () => {
    const h = createEditorHarness(['hello', 'world', ''])
    const dispose = attachMonacoInputCompat(h.editor, h.host, TABLET_CAPS, { monacoApi: h.monacoApi })

    const oldTa = h.getInputArea()
    const newTa = h.rebuildInputArea()
    expect(newTa).not.toBe(oldTa)

    // Detached old textarea must not trigger edits
    const oldEv = makeBeforeInput({ inputType: 'deleteContentBackward', cancelable: true })
    oldTa.dispatchEvent(oldEv)
    expect(h.editor.executeEdits).not.toHaveBeenCalled()

    // Recreated textarea must still trigger line-start backspace merge
    const newEv = makeBeforeInput({ inputType: 'deleteContentBackward', cancelable: true })
    newTa.dispatchEvent(newEv)
    expect(newEv.defaultPrevented).toBe(true)
    expect(h.editor.executeEdits).toHaveBeenCalledTimes(1)
    expect(h.editor.executeEdits.mock.calls[0][0]).toBe('ime-compat-line-start-bs')

    dispose()
    h.cleanup()
  })

  it('3. prevents recursion during desktop-reset synthetic compositionstart/compositionend dispatch', () => {
    let clock = 100
    const h = createEditorHarness(['line1', 'line2', ''])
    const dispose = attachMonacoInputCompat(h.editor, h.host, TABLET_CAPS, {
      monacoApi: h.monacoApi,
      now: () => clock,
    })
    const ta = h.getInputArea()
    const seen = []
    ta.addEventListener('compositionstart', () => seen.push('cs'))
    ta.addEventListener('compositionend', () => seen.push('ce'))

    // Simulate stuck composition started earlier on line 2
    h.setSelection(2, 5)
    ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
    h.setSelection(3, 1)
    clock = 700

    const bsEv = makeBeforeInput({ inputType: 'deleteContentBackward', cancelable: true })
    ta.dispatchEvent(bsEv)

    expect(bsEv.defaultPrevented).toBe(true)
    // Initial cs + synthetic reset cs + synthetic reset ce (no infinite recursion)
    expect(seen).toEqual(['cs', 'cs', 'ce'])
    expect(h.editor.executeEdits).toHaveBeenCalledTimes(1)

    dispose()
    h.cleanup()
  })

  it('4. bypasses all handlers when escape hatch (?no-ime-compat=1) is active', () => {
    const h = createEditorHarness()
    const disabledCaps = { ...TABLET_CAPS, disabled: true, enablePasteIndent: false, enableLineStartBackspace: false }
    const dispose = attachMonacoInputCompat(h.editor, h.host, disabledCaps, { monacoApi: h.monacoApi })

    const bsEv = makeBeforeInput({ inputType: 'deleteContentBackward', cancelable: true })
    h.getInputArea().dispatchEvent(bsEv)
    expect(bsEv.defaultPrevented).toBe(false)
    expect(h.editor.executeEdits).not.toHaveBeenCalled()

    dispose()
    h.cleanup()
  })

  it('5. removes all listeners and cancels pending bridge rAF on dispose()', () => {
    const cancelSpy = vi.spyOn(globalThis, 'cancelAnimationFrame')
    const rafSpy = vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(42)

    const h = createEditorHarness()
    const dispose = attachMonacoInputCompat(h.editor, h.host, ANDROID_CAPS, { monacoApi: h.monacoApi })
    const ta = h.getInputArea()
    ta.value = 'df'
    h.setSelection(2, 3)

    ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
    ta.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: 'df' }))
    expect(rafSpy).toHaveBeenCalledTimes(1)

    dispose()
    expect(cancelSpy).toHaveBeenCalledWith(42)

    h.setSelection(3, 1)
    const bsEv = makeBeforeInput({ inputType: 'deleteContentBackward', cancelable: true })
    ta.dispatchEvent(bsEv)
    expect(bsEv.defaultPrevented).toBe(false)
    expect(h.editor.executeEdits).not.toHaveBeenCalled()

    h.cleanup()
  })

  it('6. flushes composition via in-editor proxy textarea on desktop-UA tablet and waits for compositionend -> trailing input -> blur (report-04 sequence)', async () => {
    vi.useFakeTimers()
    try {
      const h = createEditorHarness(['ios'])
      const compat = attachMonacoInputCompat(h.editor, h.host, TABLET_CAPS, {
        monacoApi: h.monacoApi,
        flushTimeoutMs: 80,
        flushBlurGraceMs: 24,
      })
      const ta = h.getInputArea()
      ta.value = 'ios'
      ta.focus()
      const taFocusSpy = vi.spyOn(ta, 'focus')

      // Enter composition (simulating Sogou typing "ios")
      ta.classList.add('ime-input')
      ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
      ta.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: 'ios' }))
      expect(compat.isComposing()).toBe(true)

      // Intercept proxy focus to simulate Firefox 158 + Sogou real timing from report-04:
      // compositionend at +2ms -> trailing input(isComposing=false) at +15ms -> blur at +16ms
      let proxyFocusOpts = null
      let proxyEl = null
      const origFocus = HTMLElement.prototype.focus
      vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (opts) {
        if (this instanceof HTMLTextAreaElement && this.classList.contains('ime-flush-proxy')) {
          proxyEl = this
          proxyFocusOpts = opts
          // Do not synchronously fire jsdom blur; replay Gecko async sequence instead
          Object.defineProperty(document, 'activeElement', {
            value: this,
            configurable: true,
          })
          setTimeout(() => {
            ta.classList.remove('ime-input')
            ta.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'ios' }))
          }, 2)
          setTimeout(() => {
            const trailingInput = new Event('input', { bubbles: true })
            Object.defineProperty(trailingInput, 'inputType', { value: 'insertCompositionText' })
            Object.defineProperty(trailingInput, 'isComposing', { value: false })
            ta.dispatchEvent(trailingInput)
          }, 15)
          setTimeout(() => {
            ta.dispatchEvent(new FocusEvent('blur', { bubbles: false }))
          }, 16)
          return
        }
        if (this === ta) {
          Object.defineProperty(document, 'activeElement', {
            value: ta,
            configurable: true,
          })
        }
        return origFocus.call(this, opts)
      })

      let resolved = false
      const p1 = compat.flushComposition()
      // Re-entrancy lock: concurrent calls share the exact same in-flight promise
      const p2 = compat.flushComposition()
      expect(p2).toBe(p1)
      p1.then(() => {
        resolved = true
      })

      // Proxy must live inside .monaco-editor (keeps App.vue editorFocused=true) and use preventScroll
      expect(proxyEl).not.toBeNull()
      expect(proxyEl.closest('.monaco-editor')).toBe(h.editorDom)
      expect(proxyFocusOpts).toEqual({ preventScroll: true })

      // After compositionend (+2ms), must STILL wait for trailing input (+15ms) and blur (+16ms)
      await vi.advanceTimersByTimeAsync(10)
      expect(resolved).toBe(false)

      // After blur (+16ms) + microtask, flush settles and restores focus to textarea with preventScroll
      await vi.advanceTimersByTimeAsync(10)
      expect(resolved).toBe(true)
      expect(await p1).toBe(true)
      expect(compat.isComposing()).toBe(false)
      expect(taFocusSpy).toHaveBeenCalledWith({ preventScroll: true })

      // Subsequent call when no longer composing is a no-op
      expect(await compat.flushComposition()).toBe(false)

      compat.dispose()
      expect(h.editorDom.querySelector('.ime-flush-proxy')).toBeNull()
      delete document.activeElement
      h.cleanup()
    } finally {
      vi.useRealTimers()
    }
  })

  it('7. settles immediately on synchronous compositionend + blur and still detects composing via .ime-input after >10s pause', async () => {
    let clock = 0
    const h = createEditorHarness(['ios'])
    const compat = attachMonacoInputCompat(h.editor, h.host, TABLET_CAPS, {
      monacoApi: h.monacoApi,
      now: () => clock,
    })
    const ta = h.getInputArea()
    ta.focus()
    ta.classList.add('ime-input')
    ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))

    // Simulate 40s pause (like report-01 seq 14 -> 15) followed by an unrelated event healing machine state
    clock = 45_000
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Process', keyCode: 229, bubbles: true }))
    // Even if machine's 10s TTL healed, Monaco's .ime-input class still reports active composition
    expect(compat.isComposing()).toBe(true)

    // When jsdom fires blur synchronously on proxy.focus(), emit compositionend right before/during blur
    ta.addEventListener(
      'blur',
      () => {
        ta.classList.remove('ime-input')
        ta.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'ios' }))
      },
      { once: true },
    )

    const flushed = await compat.flushComposition()
    expect(flushed).toBe(true)
    expect(document.activeElement).toBe(ta)
    expect(compat.isComposing()).toBe(false)

    compat.dispose()
    h.cleanup()
  })

  it('8. bypasses flushComposition on Chrome EditContext and ?no-ime-compat=1, and cleans up on dispose mid-flush', async () => {
    const h = createEditorHarness(['ios'])
    const chromeCaps = detectInputCompatCapabilities({
      userAgent: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/136.0.0.0 Mobile Safari/537.36',
      maxTouchPoints: 5,
      search: '',
      hasEditContext: true,
    })
    const chromeCompat = attachMonacoInputCompat(h.editor, h.host, chromeCaps, { monacoApi: h.monacoApi })
    const ta = h.getInputArea()
    ta.classList.add('ime-input')
    expect(chromeCompat.isComposing()).toBe(false)
    expect(await chromeCompat.flushComposition()).toBe(false)
    expect(h.editorDom.querySelector('.ime-flush-proxy')).toBeNull()
    chromeCompat.dispose()

    // Dispose while flush is awaiting blur grace must resolve false and remove proxy
    vi.useFakeTimers()
    try {
      const tabletCompat = attachMonacoInputCompat(h.editor, h.host, TABLET_CAPS, {
        monacoApi: h.monacoApi,
        flushTimeoutMs: 80,
        flushBlurGraceMs: 24,
      })
      ta.focus()
      ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
      const inFlight = tabletCompat.flushComposition()
      expect(h.editorDom.querySelector('.ime-flush-proxy')).not.toBeNull()
      tabletCompat.dispose()
      expect(await inFlight).toBe(false)
      expect(h.editorDom.querySelector('.ime-flush-proxy')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
    h.cleanup()
  })

  it('9. does not steal focus back if user moved focus to Find Widget during flush', async () => {
    vi.useFakeTimers()
    try {
      const h = createEditorHarness(['ios'])
      const compat = attachMonacoInputCompat(h.editor, h.host, TABLET_CAPS, {
        monacoApi: h.monacoApi,
        flushTimeoutMs: 80,
        flushBlurGraceMs: 24,
      })
      const ta = h.getInputArea()
      ta.focus()
      ta.classList.add('ime-input')
      ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))

      const p = compat.flushComposition()
      // User actively focuses Find Widget before grace window expires
      h.findInput.focus()
      await vi.advanceTimersByTimeAsync(30)
      expect(await p).toBe(true)
      expect(document.activeElement).toBe(h.findInput)

      compat.dispose()
      h.cleanup()
    } finally {
      vi.useRealTimers()
    }
  })
})
