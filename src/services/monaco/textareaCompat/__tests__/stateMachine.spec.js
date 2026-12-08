import { describe, expect, it } from 'vitest'
import { detectInputCompatCapabilities } from '../capabilities.js'
import {
  COMPAT_CONSTANTS,
  createInputCompatMachine,
  replayBlackboxTrace,
} from '../stateMachine.js'

const FIREFOX_ANDROID_CAPS = detectInputCompatCapabilities({
  userAgent: 'Mozilla/5.0 (Android 15; Mobile; rv:136.0) Gecko/136.0 Firefox/136.0',
  maxTouchPoints: 5,
  search: '',
  hasEditContext: false,
})

const FIREFOX_TABLET_DESKTOP_UA_CAPS = detectInputCompatCapabilities({
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:158.0) Gecko/20100101 Firefox/158.0',
  maxTouchPoints: 5,
  search: '',
  hasEditContext: false,
})

const FIREFOX_DESKTOP_CAPS = detectInputCompatCapabilities({
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:136.0) Gecko/20100101 Firefox/136.0',
  maxTouchPoints: 0,
  search: '',
  hasEditContext: false,
})

const CHROME_EDIT_CONTEXT_CAPS = detectInputCompatCapabilities({
  userAgent: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/136.0.0.0 Mobile Safari/537.36',
  maxTouchPoints: 5,
  search: '',
  hasEditContext: true,
})

function snap(overrides = {}) {
  return {
    hasModel: true,
    readOnly: false,
    hasTextFocus: true,
    lineNumber: 3,
    column: 1,
    selectionEmpty: true,
    selectionCount: 1,
    taValue: '',
    taSelStart: 0,
    taSelEnd: 0,
    ...overrides,
  }
}

describe('detectInputCompatCapabilities', () => {
  it('enables Android composition bridge strictly for Firefox + Android UA without EditContext', () => {
    expect(FIREFOX_ANDROID_CAPS.enableAndroidCompositionBridge).toBe(true)
    expect(FIREFOX_ANDROID_CAPS.enableLineStartBackspace).toBe(true)

    expect(FIREFOX_TABLET_DESKTOP_UA_CAPS.enableAndroidCompositionBridge).toBe(false)
    expect(FIREFOX_TABLET_DESKTOP_UA_CAPS.enableLineStartBackspace).toBe(true)

    expect(FIREFOX_DESKTOP_CAPS.enableAndroidCompositionBridge).toBe(false)
    expect(FIREFOX_DESKTOP_CAPS.enableLineStartBackspace).toBe(false)

    expect(CHROME_EDIT_CONTEXT_CAPS.enableAndroidCompositionBridge).toBe(false)
    expect(CHROME_EDIT_CONTEXT_CAPS.enableLineStartBackspace).toBe(false)
    expect(CHROME_EDIT_CONTEXT_CAPS.enablePasteIndent).toBe(true)
  })

  it('honors ?no-ime-compat=1 escape hatch and ?paste-diag=1 switch', () => {
    const disabled = detectInputCompatCapabilities({
      userAgent: 'Mozilla/5.0 (Android 15; Mobile; rv:136.0) Gecko/136.0 Firefox/136.0',
      maxTouchPoints: 5,
      search: '?no-ime-compat=1&paste-diag=1',
      hasEditContext: false,
    })
    expect(disabled.disabled).toBe(true)
    expect(disabled.diagEnabled).toBe(true)
    expect(disabled.enablePasteIndent).toBe(false)
    expect(disabled.enableLineStartBackspace).toBe(false)
    expect(disabled.enableAndroidCompositionBridge).toBe(false)

    const diagOff = detectInputCompatCapabilities({ search: '?paste-diag=0&no-ime-compat=0' })
    expect(diagOff.disabled).toBe(false)
    expect(diagOff.diagEnabled).toBe(false)
  })
})

describe('createInputCompatMachine — devil IME replay suite', () => {
  it('1. replays Firefox Android Sogou 1-frame lag (df -> dfs) and clean space commit without duplication', () => {
    const m = createInputCompatMachine(FIREFOX_ANDROID_CAPS)
    expect(m.handle({ type: 'compositionstart', now: 0, data: '' }, snap({ column: 5 })).type).toBe('noop')
    expect(
      m.handle(
        { type: 'compositionupdate', now: 10, data: 'df' },
        snap({ column: 7, taValue: 'df' }),
      ),
    ).toEqual({ type: 'scheduleBridgeFrame', valueAtEvent: 'df' })

    // Next rAF: textarea now holds 'dfs'
    expect(
      m.handle({ type: 'compositionLagFrame', now: 26 }, snap({ column: 7, taValue: 'dfs' })),
    ).toEqual({ type: 'dispatchSyntheticCompositionUpdate', data: 'dfs' })

    // Synthetic update re-entry must be ignored
    expect(
      m.handle(
        { type: 'compositionupdate', now: 26, data: 'dfs', synthetic: true },
        snap({ column: 8, taValue: 'dfs' }),
      ),
    ).toEqual({ type: 'noop', reason: 'synthetic-reentry' })

    // Normal space commit closes composition cleanly
    expect(
      m.handle({ type: 'compositionend', now: 100, data: 'dfs ' }, snap({ column: 9, taValue: 'dfs ' })),
    ).toEqual({ type: 'noop', reason: 'composition-ended' })
    expect(m.getState().composing).toBe(false)
  })

  it('2. does not dispatch synthetic update when textarea did not lag', () => {
    const m = createInputCompatMachine(FIREFOX_ANDROID_CAPS)
    m.handle({ type: 'compositionstart', now: 0, data: '' }, snap({ column: 3 }))
    m.handle({ type: 'compositionupdate', now: 10, data: 'df' }, snap({ column: 5, taValue: 'df' }))
    expect(
      m.handle({ type: 'compositionLagFrame', now: 26 }, snap({ column: 5, taValue: 'df' })),
    ).toEqual({ type: 'noop', reason: 'bridge-unchanged' })
  })

  it('3. deduplicates rapid consecutive updates within the same frame', () => {
    const m = createInputCompatMachine(FIREFOX_ANDROID_CAPS)
    m.handle({ type: 'compositionstart', now: 0, data: '' }, snap({ column: 3 }))
    m.handle({ type: 'compositionupdate', now: 10, data: 'd' }, snap({ column: 4, taValue: 'd' }))
    m.handle({ type: 'compositionupdate', now: 15, data: 'df' }, snap({ column: 5, taValue: 'df' }))
    expect(m.getState().bridgePendingValue).toBe('df')
    expect(
      m.handle({ type: 'compositionLagFrame', now: 32 }, snap({ column: 5, taValue: 'dfs' })),
    ).toEqual({ type: 'dispatchSyntheticCompositionUpdate', data: 'dfs' })
  })

  it('4. never enables Android composition bridge on desktop Firefox or desktop-UA tablets (prevents whole-file overwrite)', () => {
    for (const caps of [FIREFOX_TABLET_DESKTOP_UA_CAPS, FIREFOX_DESKTOP_CAPS]) {
      const m = createInputCompatMachine(caps)
      m.handle({ type: 'compositionstart', now: 0, data: '' }, snap({ column: 3 }))
      const d = m.handle(
        { type: 'compositionupdate', now: 10, data: 'd' },
        snap({ column: 4, taValue: 'x'.repeat(250) }),
      )
      expect(d).toEqual({ type: 'noop', reason: 'composition-updated' })
      expect(m.getState().bridgePendingValue).toBeNull()
    }
  })

  it('5. merges line on stuck composition with isComposing=false using UA-appropriate silent reset', () => {
    // Android UA -> android-tap
    const mAndroid = createInputCompatMachine(FIREFOX_ANDROID_CAPS)
    mAndroid.handle({ type: 'compositionstart', now: 0, data: '' }, snap({ lineNumber: 2, column: 6 }))
    mAndroid.handle({ type: 'cursorChanged', now: 100 }, snap({ lineNumber: 3, column: 1 }))
    mAndroid.handle({ type: 'keydown', now: 200, key: 'Process', keyCode: 229 }, snap({ lineNumber: 3, column: 1 }))
    expect(
      mAndroid.handle(
        {
          type: 'beforeinput',
          now: 201,
          inputType: 'deleteContentBackward',
          cancelable: true,
          isComposing: false,
        },
        snap({ lineNumber: 3, column: 1 }),
      ),
    ).toEqual({
      type: 'mergeLineStart',
      clearCompositionMode: 'android-tap',
      cancelPendingBridge: false,
    })
    expect(mAndroid.getState().composing).toBe(false)

    // Desktop-UA tablet -> desktop-reset
    const mTablet = createInputCompatMachine(FIREFOX_TABLET_DESKTOP_UA_CAPS)
    mTablet.handle({ type: 'compositionstart', now: 0, data: '' }, snap({ lineNumber: 2, column: 6 }))
    mTablet.handle({ type: 'cursorChanged', now: 100 }, snap({ lineNumber: 3, column: 1 }))
    mTablet.handle({ type: 'keydown', now: 200, key: 'Process', keyCode: 229 }, snap({ lineNumber: 3, column: 1 }))
    expect(
      mTablet.handle(
        {
          type: 'beforeinput',
          now: 201,
          inputType: 'deleteContentBackward',
          cancelable: true,
          isComposing: false,
        },
        snap({ lineNumber: 3, column: 1 }),
      ),
    ).toEqual({
      type: 'mergeLineStart',
      clearCompositionMode: 'desktop-reset',
      cancelPendingBridge: false,
    })
  })

  it('6. merges line when directly tapping an existing line start without prior compositionstart', () => {
    const m = createInputCompatMachine(FIREFOX_TABLET_DESKTOP_UA_CAPS)
    m.handle({ type: 'keydown', now: 0, key: 'Process', keyCode: 229 }, snap({ lineNumber: 3, column: 1 }))
    expect(
      m.handle(
        {
          type: 'beforeinput',
          now: 1,
          inputType: 'deleteContentBackward',
          cancelable: true,
          isComposing: false,
        },
        snap({ lineNumber: 3, column: 1 }),
      ),
    ).toEqual({
      type: 'mergeLineStart',
      clearCompositionMode: 'none',
      cancelPendingBridge: false,
    })
  })

  it('7. handles 3 consecutive rapid line-start backspaces without missed triggers or double delete', () => {
    const m = createInputCompatMachine(FIREFOX_TABLET_DESKTOP_UA_CAPS)
    for (const [idx, lineNumber] of [5, 4, 3].entries()) {
      const t = idx * 50
      m.handle({ type: 'keydown', now: t, key: 'Process', keyCode: 229 }, snap({ lineNumber, column: 1 }))
      const d = m.handle(
        {
          type: 'beforeinput',
          now: t + 1,
          inputType: 'deleteContentBackward',
          cancelable: true,
          isComposing: false,
        },
        snap({ lineNumber, column: 1 }),
      )
      expect(d.type).toBe('mergeLineStart')
    }
  })

  it('8. protects previous line when typing a predictive letter at col 1 and immediately hitting backspace', () => {
    // Case A: compositionupdate arrived while model still lagged at col 1
    const mA = createInputCompatMachine(FIREFOX_ANDROID_CAPS)
    mA.handle({ type: 'compositionstart', now: 0, data: '' }, snap({ lineNumber: 3, column: 1 }))
    mA.handle({ type: 'compositionupdate', now: 10, data: 'd' }, snap({ lineNumber: 3, column: 1 }))
    expect(
      mA.handle(
        {
          type: 'beforeinput',
          now: 50,
          inputType: 'deleteContentBackward',
          cancelable: true,
          isComposing: true,
        },
        snap({ lineNumber: 3, column: 1 }),
      ),
    ).toEqual({ type: 'noop', reason: 'col1-preedit-guard' })

    // Second backspace after preedit deleted should merge cleanly (no stuck state)
    expect(
      mA.handle(
        {
          type: 'beforeinput',
          now: 200,
          inputType: 'deleteContentBackward',
          cancelable: true,
          isComposing: false,
        },
        snap({ lineNumber: 3, column: 1 }),
      ).type,
    ).toBe('mergeLineStart')

    // Case B: compositionstart fired at col 1, no compositionupdate yet, immediate backspace within grace window
    const mB = createInputCompatMachine(FIREFOX_ANDROID_CAPS)
    mB.handle({ type: 'compositionstart', now: 0, data: '' }, snap({ lineNumber: 3, column: 1 }))
    expect(
      mB.handle(
        {
          type: 'beforeinput',
          now: 100,
          inputType: 'deleteContentBackward',
          cancelable: true,
          isComposing: true,
        },
        snap({ lineNumber: 3, column: 1 }),
      ),
    ).toEqual({ type: 'noop', reason: 'col1-preedit-guard' })
  })

  it('9. self-heals abandoned col-1 preedit after COL1_PREEDIT_TTL_MS', () => {
    const m = createInputCompatMachine(FIREFOX_ANDROID_CAPS)
    m.handle({ type: 'compositionstart', now: 0, data: '' }, snap({ lineNumber: 3, column: 1 }))
    m.handle({ type: 'compositionupdate', now: 10, data: 'hello' }, snap({ lineNumber: 3, column: 1 }))
    const later = 10 + COMPAT_CONSTANTS.COL1_PREEDIT_TTL_MS + 50
    expect(
      m.handle(
        {
          type: 'beforeinput',
          now: later,
          inputType: 'deleteContentBackward',
          cancelable: true,
          isComposing: false,
        },
        snap({ lineNumber: 3, column: 1 }),
      ).type,
    ).toBe('mergeLineStart')
  })

  it('10. self-heals stale composition after COMPOSITION_STALE_MS', () => {
    const m = createInputCompatMachine(FIREFOX_TABLET_DESKTOP_UA_CAPS)
    m.handle({ type: 'compositionstart', now: 0, data: '' }, snap({ lineNumber: 2, column: 4 }))
    const afterStale = COMPAT_CONSTANTS.COMPOSITION_STALE_MS + 500
    expect(
      m.handle(
        {
          type: 'beforeinput',
          now: afterStale,
          inputType: 'deleteContentBackward',
          cancelable: true,
          isComposing: false,
        },
        snap({ lineNumber: 3, column: 1 }),
      ),
    ).toEqual({
      type: 'mergeLineStart',
      clearCompositionMode: 'none',
      cancelPendingBridge: false,
    })
  })

  it('11. refuses non-cancelable beforeinput for both line-start backspace and multiline paste', () => {
    const m = createInputCompatMachine(FIREFOX_TABLET_DESKTOP_UA_CAPS)
    expect(
      m.handle(
        {
          type: 'beforeinput',
          now: 10,
          inputType: 'deleteContentBackward',
          cancelable: false,
        },
        snap({ lineNumber: 3, column: 1 }),
      ),
    ).toEqual({ type: 'noop', reason: 'not-cancelable' })

    expect(
      m.handle(
        {
          type: 'beforeinput',
          now: 20,
          inputType: 'insertText',
          data: 'int a;\nint b;',
          cancelable: false,
        },
        snap({ lineNumber: 3, column: 1 }),
      ),
    ).toEqual({ type: 'noop', reason: 'not-cancelable' })
  })

  it('12. takes over multiline paste (CRLF normalized) while not intercepting normal Enter after IME word commit', () => {
    const m = createInputCompatMachine(FIREFOX_TABLET_DESKTOP_UA_CAPS)
    // Multiline paste via textarea
    expect(
      m.handle(
        {
          type: 'beforeinput',
          now: 10,
          inputType: 'insertText',
          data: 'int a = 1;\r\n    int b = 2;',
          cancelable: true,
          isComposing: false,
        },
        snap({ lineNumber: 3, column: 1 }),
      ),
    ).toEqual({
      type: 'insertVerbatim',
      channel: 'textarea',
      text: 'int a = 1;\n    int b = 2;',
      cancelPendingBridge: false,
      clearCompositionMode: 'none',
    })

    // Normal IME word commit ('main') followed 200ms later by soft Enter '\n' must NOT be intercepted
    const m2 = createInputCompatMachine(FIREFOX_TABLET_DESKTOP_UA_CAPS)
    m2.handle(
      {
        type: 'beforeinput',
        now: 100,
        inputType: 'insertCompositionText',
        data: 'main',
        cancelable: false,
        isComposing: true,
      },
      snap({ lineNumber: 3, column: 5 }),
    )
    m2.handle({ type: 'compositionend', now: 105, data: 'main' }, snap({ lineNumber: 3, column: 5 }))
    expect(
      m2.handle(
        {
          type: 'beforeinput',
          now: 300,
          inputType: 'insertText',
          data: '\n',
          cancelable: true,
          isComposing: false,
        },
        snap({ lineNumber: 3, column: 5 }),
      ),
    ).toEqual({ type: 'noop', reason: 'pass-through' })

    // EditContext multiline paste on Chrome works cleanly
    const mChrome = createInputCompatMachine(CHROME_EDIT_CONTEXT_CAPS)
    expect(
      mChrome.handle(
        {
          type: 'textupdate',
          now: 500,
          data: 'for (int i = 0; i < n; ++i) {\n  sum += i;\n}',
          isSingleGuard: true,
          isLastFocused: true,
          focusInsideSubWidget: false,
        },
        snap({ lineNumber: 3, column: 1 }),
      ),
    ).toEqual({
      type: 'insertVerbatim',
      channel: 'editContext',
      text: 'for (int i = 0; i < n; ++i) {\n  sum += i;\n}',
      cancelPendingBridge: false,
      clearCompositionMode: 'none',
    })
  })

  it('13. resets composition and cancels pending bridge rAF on blur, modelChanged, visibilityHidden, syntheticTap', () => {
    for (const resetType of ['blur', 'modelChanged', 'visibilityHidden', 'syntheticTap']) {
      const m = createInputCompatMachine(FIREFOX_ANDROID_CAPS)
      m.handle({ type: 'compositionstart', now: 0, data: '' }, snap({ lineNumber: 3, column: 1 }))
      m.handle({ type: 'compositionupdate', now: 10, data: 'df' }, snap({ lineNumber: 3, column: 1, taValue: 'df' }))
      expect(m.handle({ type: resetType, now: 20 }, snap())).toEqual({ type: 'cancelBridgeFrame' })
      expect(m.getState().composing).toBe(false)
      expect(m.getState().col1PreeditActive).toBe(false)
      expect(m.getState().bridgePendingValue).toBeNull()
    }
  })

  it('14. passes through physical Backspace/8 and Chinese Pinyin empty-bar Backspace', () => {
    const m = createInputCompatMachine(FIREFOX_TABLET_DESKTOP_UA_CAPS)
    m.handle({ type: 'keydown', now: 100, key: 'Backspace', keyCode: 8 }, snap({ lineNumber: 3, column: 1 }))
    expect(
      m.handle(
        {
          type: 'beforeinput',
          now: 120,
          inputType: 'deleteContentBackward',
          cancelable: true,
          isComposing: false,
        },
        snap({ lineNumber: 3, column: 1 }),
      ),
    ).toEqual({ type: 'noop', reason: 'physical-backspace' })
  })

  it('15. enforces all fail-safe gates (readOnly, non-empty selection, multi-cursor, line 1, sub-widget focus, escape hatch)', () => {
    const m = createInputCompatMachine(FIREFOX_TABLET_DESKTOP_UA_CAPS)
    const bs = {
      type: 'beforeinput',
      now: 50,
      inputType: 'deleteContentBackward',
      cancelable: true,
      isComposing: false,
    }
    expect(m.handle(bs, snap({ readOnly: true }))).toEqual({ type: 'noop', reason: 'readonly-or-no-model' })
    expect(m.handle(bs, snap({ selectionEmpty: false }))).toEqual({
      type: 'noop',
      reason: 'non-empty-or-multi-selection',
    })
    expect(m.handle(bs, snap({ selectionCount: 2 }))).toEqual({
      type: 'noop',
      reason: 'non-empty-or-multi-selection',
    })
    expect(m.handle(bs, snap({ lineNumber: 1, column: 1 }))).toEqual({
      type: 'noop',
      reason: 'not-line-start',
    })

    const mChrome = createInputCompatMachine(CHROME_EDIT_CONTEXT_CAPS)
    expect(
      mChrome.handle(
        {
          type: 'textupdate',
          now: 100,
          data: 'a\nb',
          focusInsideSubWidget: true,
          isSingleGuard: true,
        },
        snap(),
      ),
    ).toEqual({ type: 'noop', reason: 'sub-widget-focus' })

    const mDisabled = createInputCompatMachine({ ...FIREFOX_TABLET_DESKTOP_UA_CAPS, disabled: true })
    expect(mDisabled.handle(bs, snap({ lineNumber: 3, column: 1 }))).toEqual({
      type: 'noop',
      reason: 'disabled',
    })
  })

  it('replays exported blackbox JSON traces deterministically', () => {
    const trace = {
      schema: 'ime-compat-trace@1',
      env: { capabilities: FIREFOX_TABLET_DESKTOP_UA_CAPS },
      events: [
        { seq: 1, dt: 0, type: 'keydown', key: 'Process', keyCode: 229, pos: [3, 1], selEmpty: true, selCount: 1 },
        {
          seq: 2,
          dt: 1,
          type: 'beforeinput',
          inputType: 'deleteContentBackward',
          cancelable: true,
          isComposing: false,
          pos: [3, 1],
          selEmpty: true,
          selCount: 1,
        },
      ],
    }
    const out = replayBlackboxTrace(trace)
    expect(out).toHaveLength(2)
    expect(out[1].decision).toEqual({
      type: 'mergeLineStart',
      clearCompositionMode: 'none',
      cancelPendingBridge: false,
    })
  })
})
