/**
 * domAdapter —— 薄 DOM 与 Monaco 胶水层。
 *
 * 关键架构约束：
 * 1. 所有 DOM 监听均挂在持久化容器 `host` 的捕获阶段，绝不缓存单个 `textarea` 引用，也绝不
 *    使用 `requestAnimationFrame(bind)` 轮询——因此 `editor.setModel(next)` 重建 view 与新
 *    `<textarea class="inputarea">` 时永不断联。
 * 2. 所有事件先经过 `isOwnMonacoTextArea(target, editor, host)` 归属校验，严格排除 Find /
 *    Replace / Peek 等子控件输入框。
 * 3. 所有主动合成派发包裹在 `syntheticDepth` 重入锁内，彻底杜绝事件递归。
 * 4. `dispose()` 100% 释放全部监听、Monaco 订阅、rAF、定时器及模块级焦点引用。
 */
import { createInputCompatMachine } from './stateMachine.js'
import { createDiagBlackbox } from './diagBlackbox.js'
import {
  getEditContextHandlerCount,
  isEditContextHooked,
  registerEditContextHandler,
} from './editContextHook.js'

/** @type {import('monaco-editor').editor.IStandaloneCodeEditor | null} */
let lastFocusedEditor = null

/**
 * 校验事件目标是否为「当前编辑器实例自身的隐藏输入面 textarea.inputarea」。
 * @param {EventTarget | null} target
 * @param {import('monaco-editor').editor.IStandaloneCodeEditor} editor
 * @param {HTMLElement} host
 * @returns {target is HTMLTextAreaElement}
 */
export function isOwnMonacoTextArea(target, editor, host) {
  if (!(target instanceof HTMLTextAreaElement)) return false
  if (!target.classList.contains('inputarea')) return false
  if (!host.contains(target)) return false
  const editorDom = typeof editor.getDomNode === 'function' ? editor.getDomNode() : null
  if (!editorDom) return true
  const closestEditor = target.closest('.monaco-editor')
  return closestEditor === editorDom
}

/**
 * 判断当前文档焦点是否落在编辑器内部的子浮层控件（如 Find/Replace Widget）中。
 * @param {HTMLElement} host
 */
function isFocusInsideSubWidget(host) {
  if (typeof document === 'undefined') return false
  const active = document.activeElement
  if (!(active instanceof HTMLElement)) return false
  if (!host.contains(active)) return false
  return Boolean(active.closest('.find-widget, .rename-box, .reference-zone-widget'))
}

/**
 * @param {{ startLineNumber: number, startColumn: number, getStartPosition?: () => { lineNumber: number, column: number } }} selection
 * @param {string} text
 */
function endPositionOf(selection, text) {
  const start =
    typeof selection.getStartPosition === 'function'
      ? selection.getStartPosition()
      : { lineNumber: selection.startLineNumber, column: selection.startColumn }
  const lines = text.split('\n')
  const column =
    lines.length === 1 ? start.column + text.length : lines[lines.length - 1].length + 1
  return { lineNumber: start.lineNumber + lines.length - 1, column }
}

/**
 * @param {import('monaco-editor').editor.IStandaloneCodeEditor} editor
 * @param {string} text
 * @param {{ Range: any, Selection: any }} monacoApi
 */
function executeVerbatimInsert(editor, text, monacoApi) {
  const model = editor.getModel()
  const selections = editor.getSelections()
  if (!model || !selections?.length) return
  const ends = selections.map((selection) => endPositionOf(selection, text))
  const cursorState = ends.map(
    (end) => new monacoApi.Selection(end.lineNumber, end.column, end.lineNumber, end.column),
  )
  editor.pushUndoStop()
  editor.executeEdits(
    'ime-compat-paste',
    selections.map((selection) => ({ range: selection, text, forceMoveMarkers: true })),
    cursorState,
  )
  editor.pushUndoStop()
  const lastEnd = ends[ends.length - 1]
  if (lastEnd && typeof editor.revealPosition === 'function') {
    editor.revealPosition(lastEnd)
  }
}

/**
 * @param {import('monaco-editor').editor.IStandaloneCodeEditor} editor
 * @param {{ Range: any, Selection: any }} monacoApi
 */
function executeMergeLineStart(editor, monacoApi) {
  const model = editor.getModel()
  const selection = editor.getSelection()
  const position = editor.getPosition()
  if (!model || !selection || !selection.isEmpty() || !position) return
  if (editor.getSelections()?.length !== 1) return
  if (position.lineNumber <= 1 || position.column !== 1) return

  const prevLineNumber = position.lineNumber - 1
  const prevCol = model.getLineMaxColumn(prevLineNumber)
  const targetSelection = new monacoApi.Selection(prevLineNumber, prevCol, prevLineNumber, prevCol)
  editor.pushUndoStop()
  editor.executeEdits(
    'ime-compat-line-start-bs',
    [
      {
        range: new monacoApi.Range(prevLineNumber, prevCol, position.lineNumber, 1),
        text: '',
      },
    ],
    [targetSelection],
  )
  editor.pushUndoStop()
  if (typeof editor.revealPosition === 'function') {
    editor.revealPosition({ lineNumber: prevLineNumber, column: prevCol })
  }
}

/**
 * @param {import('monaco-editor').editor.IStandaloneCodeEditor} editor
 * @param {HTMLElement} host
 * @param {import('./capabilities.js').InputCompatCapabilities} capabilities
 * @param {{ monacoApi?: any, now?: () => number }} [deps]
 * @returns {() => void}
 */
export function attachMonacoInputCompat(editor, host, capabilities, deps = {}) {
  if (!editor || !host || capabilities.disabled) {
    return () => {}
  }

  const monacoApi = deps.monacoApi
  if (!monacoApi) {
    throw new Error('attachMonacoInputCompat requires deps.monacoApi')
  }
  const now = deps.now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()))
  const machine = createInputCompatMachine(capabilities)
  const blackbox = createDiagBlackbox({ enabled: capabilities.diagEnabled, capabilities, now })

  let syntheticDepth = 0
  let bridgeRaf = 0
  let readyTimer = 0
  let disposed = false

  function readOnlyFlag() {
    const optId = monacoApi?.editor?.EditorOption?.readOnly
    if (optId !== undefined && typeof editor.getOption === 'function') {
      return Boolean(editor.getOption(optId))
    }
    return false
  }

  /** @param {HTMLTextAreaElement | null} ta @returns {import('./stateMachine.js').EditorSnapshot} */
  function captureSnapshot(ta) {
    const model = editor.getModel()
    const selection = editor.getSelection()
    const selections = editor.getSelections()
    const position = editor.getPosition()
    return {
      hasModel: Boolean(model),
      readOnly: readOnlyFlag(),
      hasTextFocus: typeof editor.hasTextFocus === 'function' ? editor.hasTextFocus() : false,
      lineNumber: position?.lineNumber ?? 0,
      column: position?.column ?? 0,
      selectionEmpty: Boolean(selection?.isEmpty?.()),
      selectionCount: selections?.length ?? 0,
      taValue: ta ? ta.value : '',
      taSelStart: ta ? ta.selectionStart : 0,
      taSelEnd: ta ? ta.selectionEnd : 0,
    }
  }

  function cancelBridgeRaf() {
    if (bridgeRaf) {
      cancelAnimationFrame(bridgeRaf)
      bridgeRaf = 0
    }
  }

  /** @param {() => void} fn */
  function runSynthetic(fn) {
    syntheticDepth += 1
    try {
      fn()
    } finally {
      syntheticDepth -= 1
    }
  }

  /**
   * @param {HTMLTextAreaElement} ta
   * @param {'none'|'android-tap'|'desktop-reset'} mode
   */
  function clearStuckCompositionOnTextArea(ta, mode) {
    if (mode === 'none') return
    runSynthetic(() => {
      if (mode === 'android-tap') {
        ta.dispatchEvent(new Event('-monaco-textarea-synthetic-tap', { bubbles: true }))
      } else if (mode === 'desktop-reset') {
        // 先派发不冒泡的 compositionstart 将 Monaco CompositionContext._lastTypeTextLength 归零，
        // 再派发 compositionend({ data: '' })，确保桌面分支产出空替换而不删已有字符。
        ta.dispatchEvent(
          new CompositionEvent('compositionstart', { bubbles: false, cancelable: false, data: '' }),
        )
        ta.dispatchEvent(
          new CompositionEvent('compositionend', { bubbles: true, cancelable: false, data: '' }),
        )
      }
    })
  }

  /**
   * @param {import('./stateMachine.js').CompatDecision} decision
   * @param {Event | null} domEvent
   * @param {HTMLTextAreaElement | null} ta
   */
  function applyDecision(decision, domEvent, ta) {
    switch (decision.type) {
      case 'cancelBridgeFrame':
        cancelBridgeRaf()
        return false

      case 'scheduleBridgeFrame': {
        if (!ta) return false
        cancelBridgeRaf()
        bridgeRaf = requestAnimationFrame(() => {
          bridgeRaf = 0
          if (disposed || !ta.isConnected) return
          const snap = captureSnapshot(ta)
          const next = machine.handle({ type: 'compositionLagFrame', now: now() }, snap)
          if (next.type === 'dispatchSyntheticCompositionUpdate') {
            if (blackbox.enabled) {
              blackbox.record({
                now: now(),
                channel: 'textarea',
                type: 'compositionLagFrame',
                data: next.data,
                pos: [snap.lineNumber, snap.column],
                selEmpty: snap.selectionEmpty,
                selCount: snap.selectionCount,
                readOnly: snap.readOnly,
                taLen: snap.taValue.length,
                taSel: [snap.taSelStart, snap.taSelEnd],
                decision: next.type,
              })
            }
            runSynthetic(() => {
              ta.dispatchEvent(
                new CompositionEvent('compositionupdate', {
                  data: next.data,
                  bubbles: true,
                  cancelable: true,
                }),
              )
            })
          }
        })
        return false
      }

      case 'insertVerbatim': {
        if (decision.cancelPendingBridge) cancelBridgeRaf()
        if (decision.channel === 'textarea' && domEvent) {
          domEvent.preventDefault()
        }
        executeVerbatimInsert(editor, decision.text, monacoApi)
        return true
      }

      case 'mergeLineStart': {
        if (decision.cancelPendingBridge) cancelBridgeRaf()
        if (domEvent) domEvent.preventDefault()
        if (ta) clearStuckCompositionOnTextArea(ta, decision.clearCompositionMode)
        executeMergeLineStart(editor, monacoApi)
        return true
      }

      default:
        return false
    }
  }

  /**
   * @param {import('./stateMachine.js').CompatEvent['type']} type
   * @param {Event} domEvent
   */
  function dispatchTextAreaEvent(type, domEvent) {
    if (disposed) return
    const target = domEvent.target
    if (!isOwnMonacoTextArea(target, editor, host)) return

    const ts = now()
    const snapshot = captureSnapshot(target)
    /** @type {any} */
    const anyEv = domEvent
    const decision = machine.handle(
      {
        type,
        now: ts,
        key: anyEv.key,
        keyCode: anyEv.keyCode,
        inputType: anyEv.inputType,
        data: anyEv.data ?? null,
        cancelable: domEvent.cancelable,
        isComposing: anyEv.isComposing,
        synthetic: syntheticDepth > 0,
      },
      snapshot,
    )

    if (blackbox.enabled && syntheticDepth === 0) {
      blackbox.record({
        now: ts,
        channel: 'textarea',
        type,
        inputType: anyEv.inputType,
        key: anyEv.key,
        keyCode: anyEv.keyCode,
        data: anyEv.data ?? null,
        cancelable: domEvent.cancelable,
        isComposing: anyEv.isComposing,
        isTrusted: domEvent.isTrusted,
        targetRole: 'inputarea',
        pos: [snapshot.lineNumber, snapshot.column],
        selEmpty: snapshot.selectionEmpty,
        selCount: snapshot.selectionCount,
        readOnly: snapshot.readOnly,
        taLen: snapshot.taValue.length,
        taSel: [snapshot.taSelStart, snapshot.taSelEnd],
        decision: decision.type,
        reason: decision.type === 'noop' ? decision.reason : '',
      })
    }

    applyDecision(decision, domEvent, target)
  }

  /** 仅诊断模式记录原生 input 事件，绝不干预 */
  function onInputDiag(domEvent) {
    if (disposed || !blackbox.enabled) return
    const target = domEvent.target
    if (!isOwnMonacoTextArea(target, editor, host)) return
    const snap = captureSnapshot(target)
    /** @type {any} */
    const anyEv = domEvent
    blackbox.record({
      now: now(),
      channel: 'textarea',
      type: 'input',
      inputType: anyEv.inputType,
      data: anyEv.data ?? null,
      cancelable: domEvent.cancelable,
      isComposing: anyEv.isComposing,
      isTrusted: domEvent.isTrusted,
      targetRole: 'inputarea',
      pos: [snap.lineNumber, snap.column],
      selEmpty: snap.selectionEmpty,
      selCount: snap.selectionCount,
      readOnly: snap.readOnly,
      taLen: snap.taValue.length,
      taSel: [snap.taSelStart, snap.taSelEnd],
      decision: 'noop',
      reason: 'diag-only',
    })
  }

  /** EditContext 通道：由 editContextHook 转发 */
  function onEditContextTextUpdate(domEvent) {
    if (disposed) return false
    const ts = now()
    const snapshot = captureSnapshot(null)
    /** @type {any} */
    const anyEv = domEvent
    const subWidgetFocus = isFocusInsideSubWidget(host)
    const decision = machine.handle(
      {
        type: 'textupdate',
        now: ts,
        data: anyEv.text ?? '',
        isSingleGuard: getEditContextHandlerCount() <= 1,
        isLastFocused: lastFocusedEditor === editor,
        focusInsideSubWidget: subWidgetFocus,
        synthetic: syntheticDepth > 0,
      },
      snapshot,
    )

    if (blackbox.enabled) {
      blackbox.record({
        now: ts,
        channel: 'editContext',
        type: 'textupdate',
        data: anyEv.text ?? '',
        targetRole: subWidgetFocus ? 'sub-widget' : 'edit-context',
        pos: [snapshot.lineNumber, snapshot.column],
        selEmpty: snapshot.selectionEmpty,
        selCount: snapshot.selectionCount,
        readOnly: snapshot.readOnly,
        taLen: 0,
        taSel: [0, 0],
        decision: decision.type,
        reason: decision.type === 'noop' ? decision.reason : '',
      })
    }

    return applyDecision(decision, domEvent, null)
  }

  /** @param {'blur'|'modelChanged'|'modelContentChanged'|'cursorChanged'|'visibilityHidden'} type */
  function notifyLifecycle(type) {
    if (disposed) return
    const decision = machine.handle({ type, now: now() }, captureSnapshot(null))
    applyDecision(decision, null, null)
  }

  const onKeyDown = (ev) => dispatchTextAreaEvent('keydown', ev)
  const onBeforeInput = (ev) => dispatchTextAreaEvent('beforeinput', ev)
  const onCompStart = (ev) => dispatchTextAreaEvent('compositionstart', ev)
  const onCompUpdate = (ev) => dispatchTextAreaEvent('compositionupdate', ev)
  const onCompEnd = (ev) => dispatchTextAreaEvent('compositionend', ev)
  const onBlurCapture = (ev) => dispatchTextAreaEvent('blur', ev)
  const onSyntheticTap = (ev) => dispatchTextAreaEvent('syntheticTap', ev)
  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.hidden) {
      notifyLifecycle('visibilityHidden')
    }
  }

  // 所有 textarea 通道监听稳定挂在持久容器 host 的捕获阶段（setModel 重建 textarea 永不断联）
  host.addEventListener('keydown', onKeyDown, true)
  host.addEventListener('beforeinput', onBeforeInput, true)
  host.addEventListener('compositionstart', onCompStart, true)
  host.addEventListener('compositionupdate', onCompUpdate, true)
  host.addEventListener('compositionend', onCompEnd, true)
  host.addEventListener('blur', onBlurCapture, true)
  host.addEventListener('-monaco-textarea-synthetic-tap', onSyntheticTap, true)
  if (blackbox.enabled) {
    host.addEventListener('input', onInputDiag, true)
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }

  const unregisterEditContext = registerEditContextHandler(onEditContextTextUpdate)
  const focusSub = editor.onDidFocusEditorText(() => {
    lastFocusedEditor = editor
  })
  const blurSub = editor.onDidBlurEditorText(() => notifyLifecycle('blur'))
  const modelSub = editor.onDidChangeModel(() => notifyLifecycle('modelChanged'))
  const contentSub = editor.onDidChangeModelContent(() => notifyLifecycle('modelContentChanged'))
  const cursorSub = editor.onDidChangeCursorPosition(() => notifyLifecycle('cursorChanged'))

  if (blackbox.enabled && typeof window !== 'undefined') {
    readyTimer = window.setTimeout(() => {
      readyTimer = 0
      if (disposed) return
      const surface = host.querySelector('.native-edit-context')
        ? 'native-edit-context'
        : host.querySelector('textarea.inputarea')
          ? 'textarea'
          : 'none'
      blackbox.setSurface(surface)
      blackbox.record({
        now: now(),
        channel: surface === 'native-edit-context' ? 'editContext' : 'textarea',
        type: 'ready',
        reason: `surface=${surface} hook=${isEditContextHooked() ? 1 : 0} guards=${getEditContextHandlerCount()}`,
      })
    }, 600)
  }

  return () => {
    if (disposed) return
    disposed = true
    cancelBridgeRaf()
    if (readyTimer) {
      clearTimeout(readyTimer)
      readyTimer = 0
    }
    if (lastFocusedEditor === editor) {
      lastFocusedEditor = null
    }
    unregisterEditContext()
    focusSub.dispose()
    blurSub.dispose()
    modelSub.dispose()
    contentSub.dispose()
    cursorSub.dispose()
    host.removeEventListener('keydown', onKeyDown, true)
    host.removeEventListener('beforeinput', onBeforeInput, true)
    host.removeEventListener('compositionstart', onCompStart, true)
    host.removeEventListener('compositionupdate', onCompUpdate, true)
    host.removeEventListener('compositionend', onCompEnd, true)
    host.removeEventListener('blur', onBlurCapture, true)
    host.removeEventListener('-monaco-textarea-synthetic-tap', onSyntheticTap, true)
    if (blackbox.enabled) {
      host.removeEventListener('input', onInputDiag, true)
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
    blackbox.dispose()
  }
}
