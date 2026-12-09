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

const DEFAULT_FLUSH_TIMEOUT_MS = 80
const DEFAULT_FLUSH_BLUR_GRACE_MS = 24

function createNoopCompatHandle() {
  const dispose = () => {}
  return Object.assign(dispose, {
    dispose,
    isComposing: () => false,
    flushComposition: () => Promise.resolve(false),
  })
}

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
 * @typedef {(() => void) & {
 *   dispose: () => void,
 *   isComposing: () => boolean,
 *   flushComposition: () => Promise<boolean>,
 * }} InputCompatHandle
 */

/**
 * @param {import('monaco-editor').editor.IStandaloneCodeEditor} editor
 * @param {HTMLElement} host
 * @param {import('./capabilities.js').InputCompatCapabilities} capabilities
 * @param {{
 *   monacoApi?: any,
 *   now?: () => number,
 *   flushTimeoutMs?: number,
 *   flushBlurGraceMs?: number,
 * }} [deps]
 * @returns {InputCompatHandle}
 */
export function attachMonacoInputCompat(editor, host, capabilities, deps = {}) {
  if (!editor || !host || capabilities.disabled) {
    return createNoopCompatHandle()
  }

  const monacoApi = deps.monacoApi
  if (!monacoApi) {
    throw new Error('attachMonacoInputCompat requires deps.monacoApi')
  }
  const now = deps.now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()))
  const flushTimeoutMs = deps.flushTimeoutMs ?? DEFAULT_FLUSH_TIMEOUT_MS
  const flushBlurGraceMs = deps.flushBlurGraceMs ?? DEFAULT_FLUSH_BLUR_GRACE_MS
  const machine = createInputCompatMachine(capabilities)
  const blackbox = createDiagBlackbox({ enabled: capabilities.diagEnabled, capabilities, now })

  let syntheticDepth = 0
  let bridgeRaf = 0
  let readyTimer = 0
  let disposed = false
  /** @type {HTMLTextAreaElement | null} */
  let flushProxy = null
  /** @type {Promise<boolean> | null} */
  let activeFlushPromise = null
  /** @type {(() => void) | null} */
  let abortActiveFlush = null

  function findOwnTextArea() {
    const editorDom = typeof editor.getDomNode === 'function' ? editor.getDomNode() : null
    const root = editorDom || host
    const ta = root.querySelector('textarea.inputarea')
    return isOwnMonacoTextArea(ta, editor, host) ? ta : null
  }

  function ensureFlushProxy() {
    const container = (typeof editor.getDomNode === 'function' ? editor.getDomNode() : null) || host
    if (!flushProxy) {
      const el = document.createElement('textarea')
      el.className = 'ime-flush-proxy'
      el.tabIndex = -1
      el.setAttribute('aria-hidden', 'true')
      el.setAttribute('autocomplete', 'off')
      el.setAttribute('autocorrect', 'off')
      el.setAttribute('autocapitalize', 'off')
      el.setAttribute('spellcheck', 'false')
      el.dataset.imeFlushProxy = '1'
      // 挂在 .monaco-editor 内部以保持 App.vue 的 editorFocused 为 true（不卸载快捷栏/不中断摇杆手势）；
      // 不带 inputarea 类名，天然被 isOwnMonacoTextArea 隔离；fixed + 16px 字号避免触发布局抖动或缩放。
      el.style.cssText =
        'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;' +
        'pointer-events:none;padding:0;border:0;margin:0;font-size:16px;'
      flushProxy = el
    }
    if (flushProxy.parentNode !== container) {
      container.appendChild(flushProxy)
    }
    flushProxy.value = ''
    return flushProxy
  }

  function isComposing() {
    if (disposed || capabilities.disabled || capabilities.supportsEditContext) return false
    if (machine.getState().composing) return true
    const ta = findOwnTextArea()
    return Boolean(ta && ta.classList.contains('ime-input'))
  }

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
      const mediaMatches = (query) => {
        try {
          return window.matchMedia && window.matchMedia(query).matches ? 1 : 0
        } catch {
          return -1
        }
      }
      const uaPatchStatus =
        typeof window !== 'undefined' ? window.__ANDROID_UA_PATCH_STATUS__ || 'unset' : 'n/a'
      const maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? -1 : -1
      blackbox.record({
        now: now(),
        channel: surface === 'native-edit-context' ? 'editContext' : 'textarea',
        type: 'ready',
        reason:
          `surface=${surface} hook=${isEditContextHooked() ? 1 : 0} guards=${getEditContextHandlerCount()}` +
          ` ua=${uaPatchStatus} mtp=${maxTouchPoints}` +
          ` coarse=${mediaMatches('(pointer: coarse)')} hoverNone=${mediaMatches('(hover: none)')}`,
      })
    }, 600)
  }

  /**
   * 仅在 textarea 通道且当前处于组字态时，利用编辑器内隐形代理 textarea 切焦回切，
   * 强制浏览器原生 IME 与 Monaco 两端同时提交并结束组字，且不导致 Android 软键盘闪收。
   * 具备单飞重入锁：并发调用复用同一个进行中的 Promise。
   *
   * @returns {Promise<boolean>} true 表示本次确实执行了 flush；false 表示无需 flush 或已中止
   */
  function flushComposition() {
    if (disposed || capabilities.disabled || capabilities.supportsEditContext) {
      return Promise.resolve(false)
    }
    if (activeFlushPromise) {
      return activeFlushPromise
    }
    if (!isComposing()) {
      return Promise.resolve(false)
    }
    const ta = findOwnTextArea()
    if (!ta) {
      return Promise.resolve(false)
    }

    cancelBridgeRaf()
    const startSnap = captureSnapshot(ta)
    if (blackbox.enabled) {
      blackbox.record({
        now: now(),
        channel: 'textarea',
        type: 'flushStart',
        pos: [startSnap.lineNumber, startSnap.column],
        selEmpty: startSnap.selectionEmpty,
        selCount: startSnap.selectionCount,
        readOnly: startSnap.readOnly,
        taLen: startSnap.taValue.length,
        taSel: [startSnap.taSelStart, startSnap.taSelEnd],
        decision: 'flush',
        reason: ta.classList.contains('ime-input') ? 'ime-input' : 'machine-composing',
      })
    }

    const taHadFocus = typeof document !== 'undefined' && document.activeElement === ta
    if (!taHadFocus) {
      // textarea 当前并未持有焦点，切焦无法触发 blur；直接静默清理 Monaco 可能残存的组字态
      if (ta.classList.contains('ime-input') || machine.getState().composing) {
        clearStuckCompositionOnTextArea(ta, capabilities.isAndroidUA ? 'android-tap' : 'desktop-reset')
        machine.handle({ type: 'blur', now: now() }, captureSnapshot(ta))
      }
      if (blackbox.enabled) {
        const endSnap = captureSnapshot(ta)
        blackbox.record({
          now: now(),
          channel: 'textarea',
          type: 'flushDone',
          pos: [endSnap.lineNumber, endSnap.column],
          selEmpty: endSnap.selectionEmpty,
          selCount: endSnap.selectionCount,
          readOnly: endSnap.readOnly,
          taLen: endSnap.taValue.length,
          taSel: [endSnap.taSelStart, endSnap.taSelEnd],
          decision: 'flush',
          reason: 'not-focused',
        })
      }
      return Promise.resolve(true)
    }

    const proxy = ensureFlushProxy()

    activeFlushPromise = new Promise((resolve) => {
      let sawCompEnd = false
      let sawBlur = false
      let finished = false
      let microtaskScheduled = false
      let blurGraceTimer = 0
      let timeoutTimer = 0

      function cleanupListeners() {
        host.removeEventListener('compositionend', onFlushCompEnd, true)
        host.removeEventListener('blur', onFlushBlur, true)
        if (blurGraceTimer) {
          clearTimeout(blurGraceTimer)
          blurGraceTimer = 0
        }
        if (timeoutTimer) {
          clearTimeout(timeoutTimer)
          timeoutTimer = 0
        }
      }

      /** @param {string} reason */
      function finish(reason) {
        if (finished) return
        finished = true
        cleanupListeners()
        activeFlushPromise = null
        abortActiveFlush = null

        if (disposed) {
          resolve(false)
          return
        }

        const liveTa = ta.isConnected ? ta : findOwnTextArea()
        // 兜底：若超时仍残留 Monaco 组字态，做一次安全清理，防止继续滞留 .ime-input
        if (liveTa && (liveTa.classList.contains('ime-input') || machine.getState().composing)) {
          clearStuckCompositionOnTextArea(
            liveTa,
            capabilities.isAndroidUA ? 'android-tap' : 'desktop-reset',
          )
          machine.handle({ type: 'blur', now: now() }, captureSnapshot(liveTa))
        }

        // 仅当焦点仍在代理节点（或已落空）时归还给编辑器，不抢用户主动点去其他输入框的焦点
        const active = typeof document !== 'undefined' ? document.activeElement : null
        const shouldRestore = active === proxy || active === document.body || active === null
        proxy.value = ''
        if (shouldRestore && liveTa && liveTa.isConnected) {
          liveTa.focus({ preventScroll: true })
        }

        if (blackbox.enabled) {
          const endSnap = captureSnapshot(liveTa)
          blackbox.record({
            now: now(),
            channel: 'textarea',
            type: 'flushDone',
            pos: [endSnap.lineNumber, endSnap.column],
            selEmpty: endSnap.selectionEmpty,
            selCount: endSnap.selectionCount,
            readOnly: endSnap.readOnly,
            taLen: endSnap.taValue.length,
            taSel: [endSnap.taSelStart, endSnap.taSelEnd],
            decision: 'flush',
            reason,
          })
        }
        resolve(true)
      }

      /** @param {string} reason */
      function scheduleFinish(reason) {
        if (finished || microtaskScheduled) return
        microtaskScheduled = true
        // 排到 microtask，确保当前捕获阶段之后的 Monaco 目标阶段 onCompositionEnd / onBlur 先完整跑完
        queueMicrotask(() => finish(reason))
      }

      function onFlushCompEnd(ev) {
        if (syntheticDepth > 0 || ev.target !== ta) return
        sawCompEnd = true
        if (sawBlur) {
          scheduleFinish('comp-and-blur')
        }
      }

      function onFlushBlur(ev) {
        if (syntheticDepth > 0 || ev.target !== ta) return
        sawBlur = true
        // 实机（Firefox 158 + 搜狗）时序为 compositionend -> (+5~15ms) 尾随 input(isComposing=false) -> blur；
        // 等到 blur 再回切，既确保 compositionend 落库，也把尾随 input 吸收干净。
        if (sawCompEnd) {
          scheduleFinish('comp-and-blur')
        } else if (!blurGraceTimer) {
          // 若 blur 先于 compositionend 到达（或原生侧已非组字），留极短宽限窗接住晚到的 compositionend
          blurGraceTimer = setTimeout(() => {
            blurGraceTimer = 0
            finish('blur-grace')
          }, flushBlurGraceMs)
        }
      }

      abortActiveFlush = () => {
        if (finished) return
        finished = true
        cleanupListeners()
        activeFlushPromise = null
        abortActiveFlush = null
        resolve(false)
      }

      host.addEventListener('compositionend', onFlushCompEnd, true)
      host.addEventListener('blur', onFlushBlur, true)
      timeoutTimer = setTimeout(() => {
        timeoutTimer = 0
        finish('timeout')
      }, flushTimeoutMs)

      proxy.focus({ preventScroll: true })
    })

    return activeFlushPromise
  }

  const dispose = () => {
    if (disposed) return
    disposed = true
    abortActiveFlush?.()
    if (flushProxy) {
      flushProxy.remove()
      flushProxy = null
    }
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

  return Object.assign(dispose, {
    dispose,
    isComposing,
    flushComposition,
  })
}
