import { describe, expect, it } from 'vitest'
import { DEFAULT_SENTINEL, createBlindSentinelEngine, stripSentinel } from '../sentinelEngine.js'

/**
 * 哨兵与代理框的写入约定（与 blindDomAdapter 的 `resetProxySentinel` 一致）：
 * `value = 哨兵 + 正文`，caret 永远落在哨兵**之后**。所以下面的用例一律用 `V(text)`
 * 拼 value，而不是把哨兵缀在尾部 —— 尾边界只在前缀路径上才有意义（见后两组的「光标在哨兵前」）。
 */
const S = DEFAULT_SENTINEL
const V = (text) => `${S}${text}`

// 组字用例里的中文预编辑串。写成转义而不是直接写字面量，是为了不让 `npm run lint:text`
// 为一组「必须是真的中文」的测试数据逐个开 lint-text-ok 口子（转义后源码里不含汉字）。
/** 你好 */
const ZH_HELLO = '\u4f60\u597d'
/** 你好世界 */
const ZH_HELLO_WORLD = '\u4f60\u597d\u4e16\u754c'
/** 世界 */
const ZH_WORLD = '\u4e16\u754c'

describe('blindIme/sentinelEngine — stripSentinel', () => {
  it('1. defaults to two visible underscores', () => {
    expect(DEFAULT_SENTINEL).toBe('__')
    expect(DEFAULT_SENTINEL.length).toBe(2)
  })

  it('2. strips the boundary sentinel once and never the typed lookalike', () => {
    expect(stripSentinel(`${S}`)).toBe('')
    expect(stripSentinel(V('a'))).toBe('a')
    expect(stripSentinel(V('_'))).toBe('_')
    expect(stripSentinel(V('__'))).toBe('__')
    expect(stripSentinel(V('int x'))).toBe('int x')
    // 光标被人为挪到哨兵之前（尾边界）：只作保险，同样只剥一次
    expect(stripSentinel(`x${S}`)).toBe('x')
  })

  it('2b. a lone typed underscore is text, not a leftover sentinel', () => {
    // 用户只敲了一个下划线：value = 哨兵 + '_'，剥完就该剩一个下划线（不是空）
    expect(stripSentinel('___')).toBe('_')
    // 但「半个哨兵」（退格吃掉一个字符后的 value）必须判空，不能当正文提交
    expect(stripSentinel('_')).toBe('')
    expect(stripSentinel('')).toBe('')
  })

  it('3. guards non-string input and an empty sentinel', () => {
    expect(stripSentinel(undefined)).toBe('')
    expect(stripSentinel(null)).toBe('')
    expect(stripSentinel(123)).toBe('')
    expect(stripSentinel('abc', '')).toBe('abc')
  })

  it('3b. a custom zero-width sentinel keeps the tolerant global strip route', () => {
    const zwsp = '\u200B\u200B'
    expect(stripSentinel(`a${zwsp}`, zwsp)).toBe('a')
    expect(stripSentinel('\u200B', zwsp)).toBe('')
    expect(stripSentinel(`a\u200Bb\u200B`, zwsp)).toBe('ab')
  })
})

describe('blindIme/sentinelEngine — direct typing', () => {
  it('4. commits only the text behind the sentinel', () => {
    const engine = createBlindSentinelEngine()
    expect(engine.handle({ type: 'input', value: V('a'), inputType: 'insertText', now: 10 })).toEqual({
      action: 'commit',
      text: 'a',
      resetProxy: true,
    })
  })

  it('5. typing appends keystroke by keystroke', () => {
    const engine = createBlindSentinelEngine()
    expect(
      engine.handle({ type: 'input', value: V('a'), inputType: 'insertText', now: 10 }),
    ).toEqual(expect.objectContaining({ action: 'commit', text: 'a' }))
    expect(
      engine.handle({ type: 'input', value: V('ab'), inputType: 'insertText', now: 20 }),
    ).toEqual(expect.objectContaining({ action: 'commit', text: 'ab' }))
  })

  it('6. replacing the whole sentinel after select-all still commits', () => {
    const engine = createBlindSentinelEngine()
    expect(engine.handle({ type: 'input', value: 'abc', inputType: 'insertText', now: 10 })).toEqual({
      action: 'commit',
      text: 'abc',
      resetProxy: true,
    })
  })

  it('7. a proxy holding nothing but the sentinel never touches the model', () => {
    const engine = createBlindSentinelEngine()
    expect(engine.handle({ type: 'input', value: S, inputType: 'insertText', now: 10 })).toEqual({
      action: 'noop',
      reason: 'sentinel-unchanged',
      resetProxy: false,
    })
  })

  it('7b. a typed underscore is committed as text, never swallowed as a sentinel', () => {
    const engine = createBlindSentinelEngine()
    expect(engine.handle({ type: 'input', value: V('_'), inputType: 'insertText', now: 10 })).toEqual({
      action: 'commit',
      text: '_',
      resetProxy: true,
    })
  })

  it('7c. a doubled underscore survives, which is what makes __LINE__ typeable', () => {
    const engine = createBlindSentinelEngine()
    // 敲到第二个下划线：value = 哨兵 + '__'
    expect(
      engine.handle({ type: 'input', value: `${S}__`, inputType: 'insertText', now: 10 }),
    ).toEqual(expect.objectContaining({ action: 'commit', text: '__' }))

    // 一次性到来的整词（输入法批量补发 / 自动补全）：哨兵 + '__LINE__'
    expect(
      engine.handle({ type: 'input', value: `${S}__LINE__`, inputType: 'insertText', now: 20 }),
    ).toEqual(expect.objectContaining({ action: 'commit', text: '__LINE__' }))
  })
})

describe('blindIme/sentinelEngine — composition cycle', () => {
  it('8. previews during the cycle and commits once on compositionend', () => {
    const engine = createBlindSentinelEngine()
    const steps = []

    steps.push(engine.handle({ type: 'compositionstart', data: 'ni', now: 1 }))
    steps.push(engine.handle({ type: 'compositionupdate', data: 'nihao', now: 6 }))
    // 组字期间输入法自己的 input：正文还没定，绝不能写进 Model
    steps.push(
      engine.handle({
        type: 'input',
        value: S,
        inputType: 'insertCompositionText',
        isComposing: true,
        now: 9,
      }),
    )

    expect(steps.every((step) => step.action === 'preview')).toBe(true)
    expect(steps[0].text).toBe('ni')
    expect(steps[1].text).toBe('nihao')
    expect(engine.getState().composing).toBe(true)
    expect(engine.getState().composingText).toBe('')

    expect(
      engine.handle({
        type: 'compositionend',
        data: ZH_HELLO,
        value: V(ZH_HELLO),
        now: 20,
      }),
    ).toEqual({ action: 'commit', text: ZH_HELLO, resetProxy: true })

    const state = engine.getState()
    expect(state.composing).toBe(false)
    expect(state.composingText).toBe('')
    expect(state.lastCommitText).toBe(ZH_HELLO)
    expect(state.lastCommitAt).toBe(20)
  })

  it('9. reads proxy value when compositionupdate carries no data', () => {
    const engine = createBlindSentinelEngine()
    expect(engine.handle({ type: 'compositionstart', now: 1 })).toEqual({
      action: 'preview',
      text: '',
      resetProxy: false,
    })
    expect(engine.handle({ type: 'compositionupdate', value: V('hel'), now: 4 })).toEqual({
      action: 'preview',
      text: 'hel',
      resetProxy: false,
    })
  })

  it('10. cancelling composition clears the preview and never resurrects the old word', () => {
    const engine = createBlindSentinelEngine()
    engine.handle({ type: 'compositionstart', data: ZH_HELLO, now: 1 })
    engine.handle({ type: 'compositionupdate', data: ZH_HELLO_WORLD, now: 5 })
    expect(engine.getState().composingText).toBe(ZH_HELLO_WORLD)

    expect(engine.handle({ type: 'compositionend', data: '', value: S, now: 30 })).toEqual({
      action: 'clearPreview',
      resetProxy: true,
    })
    expect(engine.getState().composingText).toBe('')

    // 取消之后紧接着的真输入只提交自己，身上不粘旧预编辑串
    expect(
      engine.handle({ type: 'input', value: V('a'), inputType: 'insertText', now: 40 }),
    ).toEqual(expect.objectContaining({ action: 'commit', text: 'a' }))
  })
})

describe('blindIme/sentinelEngine — trailing input dedup', () => {
  it('11. swallows the Firefox 5-16ms trailing input exactly once', () => {
    const engine = createBlindSentinelEngine()
    expect(
      engine.handle({ type: 'compositionend', data: 'hello', value: V('hello'), now: 100 }),
    ).toEqual({ action: 'commit', text: 'hello', resetProxy: true })

    expect(
      engine.handle({
        type: 'input',
        value: V('hello'),
        inputType: 'insertText',
        isComposing: false,
        now: 116,
      }),
    ).toEqual({ action: 'noop', reason: 'trailing-input-dedup', resetProxy: true })

    // 去重锁已消费：用户再打同一个词必须正常提交
    expect(
      engine.handle({ type: 'input', value: V('hello'), inputType: 'insertText', now: 400 }),
    ).toEqual({ action: 'commit', text: 'hello', resetProxy: true })
  })

  it('12. the same word outside dedupWindowMs is not treated as a duplicate', () => {
    const engine = createBlindSentinelEngine({ dedupWindowMs: 80 })
    engine.handle({ type: 'compositionend', data: 'hello', value: V('hello'), now: 100 })
    expect(
      engine.handle({ type: 'input', value: V('hello'), inputType: 'insertText', now: 181 }),
    ).toEqual({ action: 'commit', text: 'hello', resetProxy: true })
  })
})

describe('blindIme/sentinelEngine — 30ms committed-prefix guard (Chrome Android)', () => {
  it('trims the already-committed prefix and commits only the new symbol', () => {
    const engine = createBlindSentinelEngine()
    expect(
      engine.handle({ type: 'compositionend', data: 'ios', value: V('ios'), now: 100 }),
    ).toEqual({ action: 'commit', text: 'ios', resetProxy: true })

    // 上屏后 10ms，输入法补一发 'ios;'：整份不等，但以刚提交的词为前缀
    expect(
      engine.handle({
        type: 'input',
        value: V('ios;'),
        inputType: 'insertText',
        isComposing: false,
        now: 110,
      }),
    ).toEqual({ action: 'commit', text: ';', resetProxy: true })
  })

  it('does not truncate once the 30ms window has passed', () => {
    const engine = createBlindSentinelEngine()
    engine.handle({ type: 'compositionend', data: 'ios', value: V('ios'), now: 100 })

    expect(
      engine.handle({
        type: 'input',
        value: V('ios;'),
        inputType: 'insertText',
        isComposing: false,
        now: 131,
      }),
    ).toEqual({ action: 'commit', text: 'ios;', resetProxy: true })
  })

  it('still reports a newline when the remainder is exactly a line break', () => {
    const engine = createBlindSentinelEngine()
    engine.handle({ type: 'compositionend', data: 'ios', value: V('ios'), now: 100 })

    expect(engine.handle({ type: 'input', value: V('ios\n'), inputType: 'insertText', now: 105 })).toEqual({
      action: 'newline',
      resetProxy: true,
    })
  })

  it('leaves a plain exact duplicate to the existing dedup path', () => {
    const engine = createBlindSentinelEngine()
    engine.handle({ type: 'compositionend', data: 'ios', value: V('ios'), now: 100 })

    expect(
      engine.handle({ type: 'input', value: V('ios'), inputType: 'insertText', now: 106 }),
    ).toEqual({ action: 'noop', reason: 'trailing-input-dedup', resetProxy: true })
  })
})

describe('blindIme/sentinelEngine — deletion', () => {
  it('13. backspace deletes exactly one character, from a full sentinel or a half-eaten one', () => {
    const engine = createBlindSentinelEngine()
    // 行首退格第一下：哨兵被吃掉一个字符，value 缩成 '_'
    expect(engine.handle({ type: 'input', value: '_', inputType: 'deleteContentBackward' })).toEqual({
      action: 'deleteLeft',
      count: 1,
      resetProxy: true,
    })
    expect(engine.handle({ type: 'input', value: '', inputType: 'deleteContentBackward' })).toEqual({
      action: 'deleteLeft',
      count: 1,
      resetProxy: true,
    })
    // 输入法不报 inputType 时靠长度判据兜住
    expect(engine.handle({ type: 'input', value: '' })).toEqual({
      action: 'deleteLeft',
      count: 1,
      resetProxy: true,
    })
  })

  it('13b. a bare sentinel with deleteContentBackward is a delete, not a noop', () => {
    const engine = createBlindSentinelEngine()
    expect(engine.handle({ type: 'input', value: S, inputType: 'deleteContentBackward' })).toEqual({
      action: 'deleteLeft',
      count: 1,
      resetProxy: true,
    })
  })

  it('14. forward delete is not captured by the length rule and deletes right', () => {
    const engine = createBlindSentinelEngine()
    expect(
      engine.handle({ type: 'input', value: '_', inputType: 'deleteContentForward' }),
    ).toEqual({ action: 'deleteRight', count: 1, resetProxy: true })
  })
})

describe('blindIme/sentinelEngine — newline and paste', () => {
  it('15. insertLineBreak / insertParagraph / bare newline all become newline', () => {
    const engine = createBlindSentinelEngine()
    expect(engine.handle({ type: 'input', value: S, inputType: 'insertLineBreak' })).toEqual({
      action: 'newline',
      resetProxy: true,
    })
    expect(engine.handle({ type: 'input', value: S, inputType: 'insertParagraph' })).toEqual({
      action: 'newline',
      resetProxy: true,
    })
    expect(engine.handle({ type: 'input', value: V('\n'), inputType: 'insertText' })).toEqual({
      action: 'newline',
      resetProxy: true,
    })
  })

  it('16. multi-line paste normalizes CRLF/CR and clears composition state', () => {
    const engine = createBlindSentinelEngine()
    engine.handle({ type: 'compositionstart', data: 'ni', now: 1 })
    expect(engine.handle({ type: 'paste', data: 'a\r\nb\rc', now: 5 })).toEqual({
      action: 'paste',
      text: 'a\nb\nc',
      resetProxy: true,
    })
    const state = engine.getState()
    expect(state.composing).toBe(false)
    expect(state.composingText).toBe('')
    expect(state.lastCommitText).toBe('')
  })

  it('17. empty paste is a noop but still resets the proxy', () => {
    const engine = createBlindSentinelEngine()
    expect(engine.handle({ type: 'paste', data: '' })).toEqual({
      action: 'noop',
      reason: 'empty-paste',
      resetProxy: true,
    })
  })
})

describe('blindIme/sentinelEngine — forceFlush fallback', () => {
  it('18. is a noop when nothing is composing', () => {
    const engine = createBlindSentinelEngine()
    expect(engine.handle({ type: 'forceFlush', now: 10 })).toEqual({
      action: 'noop',
      reason: 'not-composing',
      resetProxy: false,
    })
  })

  it('19. commits the proxy text first when composing', () => {
    const engine = createBlindSentinelEngine()
    engine.handle({ type: 'compositionstart', data: ZH_HELLO, now: 1 })
    expect(engine.handle({ type: 'forceFlush', value: V(ZH_HELLO), now: 90 })).toEqual({
      action: 'commit',
      text: ZH_HELLO,
      resetProxy: true,
    })
    expect(engine.getState().composing).toBe(false)
  })

  it('20. falls back to composingText, then clearPreview when both are empty', () => {
    const engine = createBlindSentinelEngine()
    engine.handle({ type: 'compositionupdate', data: ZH_WORLD, now: 1 })
    expect(engine.handle({ type: 'forceFlush', value: S, now: 90 })).toEqual({
      action: 'commit',
      text: ZH_WORLD,
      resetProxy: true,
    })

    engine.handle({ type: 'compositionstart', now: 100 })
    expect(engine.handle({ type: 'forceFlush', value: S, now: 190 })).toEqual({
      action: 'clearPreview',
      resetProxy: true,
    })
  })
})

describe('blindIme/sentinelEngine — state and reset', () => {
  it('21. reset() clears every internal field', () => {
    const engine = createBlindSentinelEngine()
    engine.handle({ type: 'compositionstart', data: 'ni', now: 1 })
    engine.handle({ type: 'compositionend', data: 'ni', value: V('ni'), now: 9 })
    engine.reset()
    expect(engine.getState()).toEqual({
      composing: false,
      composingText: '',
      lastCommitText: '',
      lastCommitAt: -Infinity,
    })
  })

  it('22. unknown event types are noops that keep the proxy untouched', () => {
    const engine = createBlindSentinelEngine()
    expect(engine.handle({ type: 'blur' })).toEqual({
      action: 'noop',
      reason: 'unknown-event',
      resetProxy: false,
    })
    expect(engine.handle({})).toEqual({
      action: 'noop',
      reason: 'unknown-event',
      resetProxy: false,
    })
  })
})

describe('stripSentinel with arbitrary ascii sentinels', () => {
  it('never swallows a typed zero when the sentinel is 00', () => {
    expect(stripSentinel('000', '00')).toBe('0')
    expect(stripSentinel('0000', '00')).toBe('00')
    expect(stripSentinel('00', '00')).toBe('')
    expect(stripSentinel('0', '00')).toBe('')
    expect(stripSentinel('00int x', '00')).toBe('int x')
  })

  it('never swallows typed slashes when the sentinel is //', () => {
    expect(stripSentinel('///', '//')).toBe('/')
    expect(stripSentinel('////', '//')).toBe('//')
    expect(stripSentinel('//', '//')).toBe('')
    expect(stripSentinel('/', '//')).toBe('')
    expect(stripSentinel('//a//', '//')).toBe('a//')
  })

  it('maps a broken ascii sentinel to a single deleteLeft at line start', () => {
    const zero = createBlindSentinelEngine({ sentinel: '00' })
    expect(zero.handle({ type: 'input', value: '0', now: 10 })).toMatchObject({
      action: 'deleteLeft',
      count: 1,
    })

    const slash = createBlindSentinelEngine({ sentinel: '//' })
    expect(slash.handle({ type: 'input', value: '/', now: 10 })).toMatchObject({
      action: 'deleteLeft',
      count: 1,
    })
  })
})
