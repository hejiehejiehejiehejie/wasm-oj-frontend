/**
 * stateMachine —— Monaco 隐藏 textarea / EditContext 兼容层的纯 JS 核心决策状态机。
 *
 * 零 DOM 依赖、零 Monaco 依赖：全部输入为纯数据快照与事件对象，全部输出为声明式动作指令。
 * 统一执行固定互斥优先级管道：
 *   1. 重入锁 / 逃生开关 / 超时自愈
 *   2. 粘贴缩进接管（PasteIndent）
 *   3. 行首软退格合行（LineStartBackspace）
 *   4. Firefox Android 组字滞后补发（AndroidCompositionBridge）
 *
 * Fail-Safe 铁律：宁可漏触发，绝不误删代码、绝不重字/双插、绝不卡死状态。
 */

export const COMPAT_CONSTANTS = Object.freeze({
  BULK_MIN_CHARS: 2,
  PASTE_KEYDOWN_GRACE_MS: 150,
  PASTE_FRAGMENT_WINDOW_MS: 250,
  PHYSICAL_BACKSPACE_GRACE_MS: 100,
  COL1_START_GRACE_MS: 400,
  COL1_PREEDIT_TTL_MS: 1500,
  COMPOSITION_STALE_MS: 10_000,
})

const NEG_INF = -Infinity

/**
 * @typedef {Object} EditorSnapshot
 * @property {boolean} hasModel
 * @property {boolean} readOnly
 * @property {boolean} hasTextFocus
 * @property {number} lineNumber
 * @property {number} column
 * @property {boolean} selectionEmpty
 * @property {number} selectionCount
 * @property {string} taValue
 * @property {number} taSelStart
 * @property {number} taSelEnd
 */

/**
 * @typedef {Object} CompatEvent
 * @property {'keydown'|'beforeinput'|'textupdate'|'compositionstart'|'compositionupdate'|'compositionend'|'compositionLagFrame'|'blur'|'focusout'|'syntheticTap'|'modelChanged'|'modelContentChanged'|'cursorChanged'|'visibilityHidden'} type
 * @property {number} now
 * @property {string} [key]
 * @property {number} [keyCode]
 * @property {string} [inputType]
 * @property {string | null} [data]
 * @property {boolean} [cancelable]
 * @property {boolean} [isComposing]
 * @property {boolean} [synthetic]
 * @property {boolean} [isSingleGuard]
 * @property {boolean} [isLastFocused]
 * @property {boolean} [focusInsideSubWidget]
 */

/**
 * @typedef {
 *   | { type: 'noop', reason: string }
 *   | { type: 'insertVerbatim', channel: 'textarea'|'editContext', text: string, cancelPendingBridge: boolean, clearCompositionMode: 'none'|'android-tap'|'desktop-reset' }
 *   | { type: 'mergeLineStart', clearCompositionMode: 'none'|'android-tap'|'desktop-reset', cancelPendingBridge: boolean }
 *   | { type: 'scheduleBridgeFrame', valueAtEvent: string }
 *   | { type: 'cancelBridgeFrame' }
 *   | { type: 'dispatchSyntheticCompositionUpdate', data: string }
 * } CompatDecision
 */

/**
 * @param {import('./capabilities.js').InputCompatCapabilities} capabilities
 */
export function createInputCompatMachine(capabilities) {
  const state = {
    composing: false,
    composingStartedAt: NEG_INF,
    composingUpdatedAt: NEG_INF,
    col1StartAt: NEG_INF,
    col1PreeditActive: false,
    col1PreeditAt: NEG_INF,
    lastKeydownAt: NEG_INF,
    lastPhysicalBackspaceAt: NEG_INF,
    lastPasteBulkAt: NEG_INF,
    /** @type {string | null} */
    bridgePendingValue: null,
  }

  function clearCol1Preedit() {
    state.col1StartAt = NEG_INF
    state.col1PreeditActive = false
    state.col1PreeditAt = NEG_INF
  }

  function clearComposition() {
    state.composing = false
    state.composingStartedAt = NEG_INF
    state.composingUpdatedAt = NEG_INF
    clearCol1Preedit()
  }

  /** @param {number} now */
  function healStaleState(now) {
    if (state.composing && now - state.composingUpdatedAt > COMPAT_CONSTANTS.COMPOSITION_STALE_MS) {
      clearComposition()
      state.bridgePendingValue = null
    }
    if (
      state.col1PreeditActive &&
      now - state.col1PreeditAt > COMPAT_CONSTANTS.COL1_PREEDIT_TTL_MS
    ) {
      state.col1PreeditActive = false
      state.col1PreeditAt = NEG_INF
    }
  }

  /** @param {CompatEvent} event @param {EditorSnapshot} snapshot @returns {CompatDecision} */
  function handleBeforeInput(event, snapshot) {
    // Stage 0: 行首预编辑感知，绝不误入粘贴或退格接管
    if (event.inputType === 'insertCompositionText') {
      if (snapshot.column === 1 && typeof event.data === 'string') {
        if (event.data.length > 0) {
          state.col1PreeditActive = true
          state.col1PreeditAt = event.now
        } else {
          clearCol1Preedit()
        }
      }
      return { type: 'noop', reason: 'insert-composition-text' }
    }

    // Stage 1: 粘贴缩进接管（textarea 通道最高编辑优先级）
    if (capabilities.enablePasteIndent) {
      const data = typeof event.data === 'string' ? event.data : ''
      const isMultiLine = data.length >= COMPAT_CONSTANTS.BULK_MIN_CHARS && data.includes('\n')
      const isFragmentNewline =
        data === '\n' &&
        event.now - state.lastKeydownAt >= COMPAT_CONSTANTS.PASTE_KEYDOWN_GRACE_MS &&
        event.now - state.lastPasteBulkAt < COMPAT_CONSTANTS.PASTE_FRAGMENT_WINDOW_MS

      if (isMultiLine || isFragmentNewline) {
        if (!snapshot.hasModel || snapshot.readOnly) {
          return { type: 'noop', reason: 'readonly-or-no-model' }
        }
        if (event.cancelable !== true) {
          return { type: 'noop', reason: 'not-cancelable' }
        }
        if (event.isComposing === true || state.composing) {
          return { type: 'noop', reason: 'composing-active' }
        }
        if (isMultiLine) {
          state.lastPasteBulkAt = event.now
        }
        const cancelPendingBridge = state.bridgePendingValue !== null
        state.bridgePendingValue = null
        return {
          type: 'insertVerbatim',
          channel: 'textarea',
          text: data.replace(/\r\n?/g, '\n'),
          cancelPendingBridge,
          clearCompositionMode: 'none',
        }
      }

      // 仅对明确的粘贴类单行多字符打开拆行窗口，排除正常拼音/英文联想词上屏
      if (
        data.length >= COMPAT_CONSTANTS.BULK_MIN_CHARS &&
        event.inputType === 'insertFromPaste' &&
        !event.isComposing &&
        !state.composing
      ) {
        state.lastPasteBulkAt = event.now
      }
    }

    // Stage 2: 行首软退格合行接管
    if (event.inputType === 'deleteContentBackward') {
      if (!capabilities.enableLineStartBackspace) {
        return { type: 'noop', reason: 'backspace-guard-disabled' }
      }
      if (event.cancelable !== true) {
        return { type: 'noop', reason: 'not-cancelable' }
      }
      if (event.now - state.lastPhysicalBackspaceAt < COMPAT_CONSTANTS.PHYSICAL_BACKSPACE_GRACE_MS) {
        return { type: 'noop', reason: 'physical-backspace' }
      }
      if (!snapshot.hasModel || snapshot.readOnly) {
        return { type: 'noop', reason: 'readonly-or-no-model' }
      }
      if (snapshot.selectionCount !== 1 || !snapshot.selectionEmpty) {
        return { type: 'noop', reason: 'non-empty-or-multi-selection' }
      }
      if (snapshot.lineNumber <= 1 || snapshot.column !== 1) {
        return { type: 'noop', reason: 'not-line-start' }
      }

      // 行首刚进入组字或存在未落库预编辑字符时，放行给 IME 删除预编辑字符，且放行后自愈不卡死
      const withinCol1StartGrace = event.now - state.col1StartAt < COMPAT_CONSTANTS.COL1_START_GRACE_MS
      if (state.col1PreeditActive || withinCol1StartGrace) {
        clearCol1Preedit()
        return { type: 'noop', reason: 'col1-preedit-guard' }
      }

      const clearCompositionMode = !state.composing
        ? 'none'
        : capabilities.isAndroidUA
          ? 'android-tap'
          : 'desktop-reset'
      const cancelPendingBridge = state.bridgePendingValue !== null
      clearComposition()
      state.bridgePendingValue = null
      return {
        type: 'mergeLineStart',
        clearCompositionMode,
        cancelPendingBridge,
      }
    }

    return { type: 'noop', reason: 'pass-through' }
  }

  /** @param {CompatEvent} event @param {EditorSnapshot} snapshot @returns {CompatDecision} */
  function handleTextUpdate(event, snapshot) {
    if (!capabilities.enablePasteIndent) {
      return { type: 'noop', reason: 'disabled' }
    }
    if (event.focusInsideSubWidget) {
      return { type: 'noop', reason: 'sub-widget-focus' }
    }
    if (!snapshot.hasTextFocus && !event.isLastFocused && !event.isSingleGuard) {
      return { type: 'noop', reason: 'skip-focus' }
    }
    if (!snapshot.hasModel || snapshot.readOnly) {
      return { type: 'noop', reason: 'readonly-or-no-model' }
    }

    const text = typeof event.data === 'string' ? event.data : ''
    if (!text) return { type: 'noop', reason: 'empty-text' }

    if (text.length >= COMPAT_CONSTANTS.BULK_MIN_CHARS && text.includes('\n')) {
      state.lastPasteBulkAt = event.now
      return {
        type: 'insertVerbatim',
        channel: 'editContext',
        text: text.replace(/\r\n?/g, '\n'),
        cancelPendingBridge: false,
        clearCompositionMode: 'none',
      }
    }

    if (
      text === '\n' &&
      event.now - state.lastKeydownAt >= COMPAT_CONSTANTS.PASTE_KEYDOWN_GRACE_MS &&
      event.now - state.lastPasteBulkAt < COMPAT_CONSTANTS.PASTE_FRAGMENT_WINDOW_MS
    ) {
      return {
        type: 'insertVerbatim',
        channel: 'editContext',
        text: '\n',
        cancelPendingBridge: false,
        clearCompositionMode: 'none',
      }
    }

    if (
      text.length >= COMPAT_CONSTANTS.BULK_MIN_CHARS &&
      !event.isComposing &&
      event.now - state.lastKeydownAt >= COMPAT_CONSTANTS.PASTE_KEYDOWN_GRACE_MS
    ) {
      state.lastPasteBulkAt = event.now
    }

    return { type: 'noop', reason: 'pass-through' }
  }

  /**
   * @param {CompatEvent} event
   * @param {EditorSnapshot} snapshot
   * @returns {CompatDecision}
   */
  function handle(event, snapshot) {
    if (event.synthetic === true) {
      return { type: 'noop', reason: 'synthetic-reentry' }
    }
    if (capabilities.disabled) {
      return { type: 'noop', reason: 'disabled' }
    }

    healStaleState(event.now)

    switch (event.type) {
      case 'blur':
      case 'focusout':
      case 'syntheticTap':
      case 'modelChanged':
      case 'visibilityHidden': {
        clearComposition()
        if (state.bridgePendingValue !== null) {
          state.bridgePendingValue = null
          return { type: 'cancelBridgeFrame' }
        }
        return { type: 'noop', reason: 'state-reset' }
      }

      case 'modelContentChanged':
      case 'cursorChanged': {
        clearCol1Preedit()
        return { type: 'noop', reason: 'preedit-cleared' }
      }

      case 'keydown': {
        if (event.key === 'Backspace' && event.keyCode === 8) {
          state.lastPhysicalBackspaceAt = event.now
        }
        state.lastKeydownAt = event.now
        return { type: 'noop', reason: 'keydown-recorded' }
      }

      case 'compositionstart': {
        state.composing = true
        state.composingStartedAt = event.now
        state.composingUpdatedAt = event.now
        if (snapshot.column === 1) {
          state.col1StartAt = event.now
          if (typeof event.data === 'string' && event.data.length > 0) {
            state.col1PreeditActive = true
            state.col1PreeditAt = event.now
          }
        }
        return { type: 'noop', reason: 'composition-started' }
      }

      case 'compositionupdate': {
        if (!state.composing) {
          state.composing = true
          state.composingStartedAt = event.now
        }
        state.composingUpdatedAt = event.now
        if (snapshot.column === 1) {
          if (typeof event.data === 'string' && event.data.length > 0) {
            state.col1PreeditActive = true
            state.col1PreeditAt = event.now
          } else if (event.data === '') {
            clearCol1Preedit()
          }
        }
        // Stage 3: 仅在 Firefox + Android UA（Monaco isAndroid===true）补发组字滞后帧
        if (capabilities.enableAndroidCompositionBridge && !snapshot.readOnly) {
          state.bridgePendingValue = snapshot.taValue
          return { type: 'scheduleBridgeFrame', valueAtEvent: snapshot.taValue }
        }
        return { type: 'noop', reason: 'composition-updated' }
      }

      case 'compositionLagFrame': {
        const expected = state.bridgePendingValue
        state.bridgePendingValue = null
        if (
          !capabilities.enableAndroidCompositionBridge ||
          !state.composing ||
          expected === null ||
          snapshot.readOnly
        ) {
          return { type: 'noop', reason: 'bridge-aborted' }
        }
        if (snapshot.taValue === expected) {
          return { type: 'noop', reason: 'bridge-unchanged' }
        }
        return { type: 'dispatchSyntheticCompositionUpdate', data: snapshot.taValue }
      }

      case 'compositionend': {
        clearComposition()
        if (state.bridgePendingValue !== null) {
          state.bridgePendingValue = null
          return { type: 'cancelBridgeFrame' }
        }
        return { type: 'noop', reason: 'composition-ended' }
      }

      case 'beforeinput':
        return handleBeforeInput(event, snapshot)

      case 'textupdate':
        return handleTextUpdate(event, snapshot)

      default:
        return { type: 'noop', reason: 'unknown-event' }
    }
  }

  return {
    handle,
    getState() {
      return { ...state }
    },
  }
}

/**
 * 将 `?paste-diag=1` 黑匣子导出的 `ime-compat-trace@1` JSON 直接回放至纯状态机，
 * 便于把任意真机抓包快速转成 Vitest 回归测试。
 *
 * @param {{ env?: { capabilities?: import('./capabilities.js').InputCompatCapabilities }, events?: Array<any> }} trace
 * @param {import('./capabilities.js').InputCompatCapabilities} [capabilitiesOverride]
 * @returns {Array<{ seq: number, type: string, decision: CompatDecision }>}
 */
export function replayBlackboxTrace(trace, capabilitiesOverride) {
  const caps = capabilitiesOverride || trace?.env?.capabilities
  if (!caps) {
    throw new Error('replayBlackboxTrace requires capabilities')
  }
  const machine = createInputCompatMachine(caps)
  const results = []
  for (const item of trace?.events || []) {
    if (item.type === 'input' || item.type === 'ready') continue
    const pos = Array.isArray(item.pos) ? item.pos : [0, 0]
    const taSel = Array.isArray(item.taSel) ? item.taSel : [0, 0]
    /** @type {EditorSnapshot} */
    const snapshot = {
      hasModel: pos[0] > 0,
      readOnly: Boolean(item.readOnly),
      hasTextFocus: item.hasTextFocus ?? true,
      lineNumber: pos[0] || 0,
      column: pos[1] || 0,
      selectionEmpty: item.selEmpty ?? true,
      selectionCount: item.selCount ?? 1,
      taValue: typeof item.taValue === 'string' ? item.taValue : 'x'.repeat(item.taLen || 0),
      taSelStart: taSel[0] || 0,
      taSelEnd: taSel[1] || 0,
    }
    /** @type {CompatEvent} */
    const event = {
      type: item.type,
      now: typeof item.dt === 'number' ? item.dt : 0,
      key: item.key ?? undefined,
      keyCode: item.keyCode ?? undefined,
      inputType: item.inputType ?? undefined,
      data: item.data ?? null,
      cancelable: item.cancelable ?? undefined,
      isComposing: item.isComposing ?? undefined,
      isSingleGuard: item.isSingleGuard ?? true,
      isLastFocused: item.isLastFocused ?? true,
      focusInsideSubWidget: item.targetRole === 'sub-widget',
    }
    results.push({
      seq: item.seq ?? results.length + 1,
      type: item.type,
      decision: machine.handle(event, snapshot),
    })
  }
  return results
}
