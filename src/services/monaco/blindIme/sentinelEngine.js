/**
 * blindIme/sentinelEngine —— 盲写输入系统的纯状态机（阶段 1）。
 *
 * 【这个文件解决什么】
 * Monaco 的 EditContext 通道与 textarea 通道都没法既「让输入法正常组字」又「让代码里的
 * `'` / `"` / `{` 这类字符不被拼音候选词重组合」。盲写的做法是：在输入宿主（隐形代理
 * textarea）里**始终留一个哨兵**当「光标前的可删字符」，用户看到的一切文本都由我们自己
 * 写进 Model；输入法每次上屏 / 删除，都先落在哨兵边界上，再由这里换算出语义动作。
 *
 * 【为什么哨兵是 `'__'`（两个下划线）】
 * - **可见 ASCII**：零宽空格在各家输入法里被处理的路径千差万别（有的交给候选区、有的吃掉
 *   一半），回声盾与去重判据于是失真，真机上根本没法解释「这一拍到底发生了什么」。换成
 *   可见字符后，输入法走的是与普通正文完全相同的通路，行为可被观察、可被解释。
 * - **反联想**：`_` 是非单词字符，搜狗的英文预测不会把它算进单词边界，旧词不会被拼回去；
 *   它又不是空白，不会被部分输入法折叠成句号。
 * - **长度 2**：保证光标前恒有可删字符（删掉一个还剩一个），不会退到「value 为空」被浏览器
 *   当成空框而把组合框位置算飞。
 *
 * 代价只有一个：哨兵字符用户自己也能打出来（`_`）。所以剥离必须按**边界**做，绝不能全局
 * 删字符 —— 否则用户敲的 `_` / `__` 会被当成哨兵吞掉（见 `stripSentinel`）。这条是硬约束，
 * 改哨兵前先读那一节。
 *
 * 【纯度的边界】
 * 本文件严禁 access `window` / `document` / Monaco 实例 / 定时器。输入只有 event 对象，
 * 输出只有声明式 `{ action, ... }`。DOM 与 Model 的落地在后续阶段的适配层，这样这套
 * 语义才能被 Vitest 用一段 JSON 完整回放。
 *
 * 【Fail-Safe 铁律】
 * 宁可少提交、多预览一帧，也绝不重字、绝不双插、绝不把用户取消掉的旧词写回去。
 */

/**
 * 光标前的可删哨兵：两个下划线（可见 ASCII，理由见文件头）。
 *
 * 它是**唯一出处** —— 适配层、覆盖层、路由判定全读这里，别处不许再写字面量。
 * 单测可以用 `createBlindSentinelEngine({ sentinel })` 换别的串（例如回放零宽空格的旧行为）。
 */
export const DEFAULT_SENTINEL = '__'

/** 可见 ASCII 串（空格到 `~`）：用来区分「用户可能打出来的哨兵」与「不可见哨兵」 */
const PRINTABLE_ASCII_RE = /^[ -~]+$/

const DEFAULT_DEDUP_WINDOW_MS = 80

/**
 * Chrome 安卓的「已提交前缀 + 新字符」竞态窗口。
 *
 * 上屏时输入法经常先报 `compositionend('ios')`，紧接着 5–16ms 内又补一发 `input`，
 * 而这发的 value 不是「整份重复」而是 `'ios;'` —— 已提交的前缀 + 刚敲的符号。整份精确
 * 相等接不住它，于是 `;` 会把 `ios` 再写一遍，屏幕上就是「输入符号后跟着旧字母」。
 * 窗口取 30ms：比安卓上实测的 5–16ms 宽一倍，又远小于两个真实按键的间隔。
 */
const PREFIX_DEDUP_WINDOW_MS = 30

/**
 * 移除字符串里的哨兵。
 *
 * 两套策略，分界线是「哨兵字符用户能不能打出来」：
 *
 * 1. **可见 ASCII 哨兵**（默认 `'__'`）只按**边界**剥一次。全局删除会把用户自己敲的 `_`
 *    一起吞掉 —— 打了 `_` 屏幕上却什么都没有，这是绝对不能出现的。代理框的写入约定是
 *    「caret 永远落在哨兵之后」，用户输入因此追加在哨兵**后面**（`value = 哨兵 + 正文`），
 *    所以前边界是主路径，尾边界只作保险（光标被人为挪到哨兵前时才会命中）。
 *    另外，退格把哨兵尾字符吃掉后 `value` 会缩成哨兵的**前缀**：这种残哨兵必须判为空，
 *    否则会被当成正文提交出去（`'__'` 退一格成 `'_'` 就变成提交一个下划线）。
 *
 * 2. **不可见哨兵**（非 ASCII，例如旧方案的两个零宽空格）保留原来的宽容策略：按**单字符**
 *    全局剥离。输入法在组字 / 删除过程中经常只吃掉一个零宽空格，整串替换会漏掉这半截残留，
 *    于是下一帧又被当成正文提交上去。零宽字符用户打不出来，全局剥离不会误伤。
 *    这条路现在只剩「单测回放旧行为」与「调用方显式传自定义哨兵」两种用法。
 *
 * @param {unknown} raw
 * @param {string} [sentinel]
 * @returns {string}
 */
export function stripSentinel(raw, sentinel = DEFAULT_SENTINEL) {
  if (typeof raw !== 'string' || raw === '') return ''
  if (typeof sentinel !== 'string' || sentinel === '') return raw

  if (!PRINTABLE_ASCII_RE.test(sentinel)) {
    let out = raw
    for (const ch of new Set(sentinel)) {
      if (out.includes(ch)) out = out.split(ch).join('')
    }
    return out
  }

  if (raw.startsWith(sentinel)) return raw.slice(sentinel.length)
  if (raw.endsWith(sentinel)) return raw.slice(0, -sentinel.length)
  if (raw.length < sentinel.length && sentinel.startsWith(raw)) return ''
  return raw
}

/**
 * @typedef {{ action: 'preview', text: string, resetProxy: boolean }
 *   | { action: 'commit', text: string, resetProxy: boolean }
 *   | { action: 'clearPreview', resetProxy: boolean }
 *   | { action: 'newline', resetProxy: boolean }
 *   | { action: 'deleteLeft', count: number, resetProxy: boolean }
 *   | { action: 'deleteRight', count: number, resetProxy: boolean }
 *   | { action: 'paste', text: string, resetProxy: boolean }
 *   | { action: 'noop', reason: string, resetProxy: boolean }} SentinelDecision
 */

/**
 * @typedef {Object} SentinelState
 * @property {boolean} composing
 * @property {string} composingText
 * @property {string} lastCommitText
 * @property {number} lastCommitAt
 */

/**
 * @param {{ sentinel?: string, dedupWindowMs?: number }} [options]
 */
export function createBlindSentinelEngine(options = {}) {
  const sentinel =
    typeof options.sentinel === 'string' && options.sentinel !== ''
      ? options.sentinel
      : DEFAULT_SENTINEL
  const dedupWindowMs = Number.isFinite(options.dedupWindowMs)
    ? options.dedupWindowMs
    : DEFAULT_DEDUP_WINDOW_MS

  /** @type {SentinelState} */
  const state = {
    composing: false,
    composingText: '',
    lastCommitText: '',
    lastCommitAt: -Infinity,
  }

  function normalizeNewlines(text) {
    return text.replace(/\r\n?/g, '\n')
  }

  /** @param {string} committed @param {number} now @returns {SentinelDecision} */
  function commitText(committed, now) {
    state.lastCommitText = committed
    state.lastCommitAt = now
    return { action: 'commit', text: normalizeNewlines(committed), resetProxy: true }
  }

  /**
   * @param {{
   *   type?: string,
   *   value?: string,
   *   data?: unknown,
   *   inputType?: string,
   *   isComposing?: boolean,
   *   now?: number,
   * }} [event]
   * @returns {SentinelDecision}
   */
  function handle(event = {}) {
    const type = typeof event.type === 'string' ? event.type : ''
    const value = typeof event.value === 'string' ? event.value : ''
    const data = event.data
    const inputType = typeof event.inputType === 'string' ? event.inputType : ''
    const isComposing = event.isComposing === true
    const now = Number.isFinite(event.now) ? event.now : 0

    switch (type) {
      // 组字开始：只清去上一拍的提交痕迹，不动 composingText 之外的任何状态。
      case 'compositionstart': {
        state.composing = true
        state.lastCommitText = ''
        state.composingText = stripSentinel(typeof data === 'string' ? data : '', sentinel)
        return { action: 'preview', text: state.composingText, resetProxy: false }
      }

      // 组字中：data 缺失时退回读 proxy.value（Firefox 部分版本只更新 value 不带 data）。
      case 'compositionupdate': {
        state.composing = true
        const raw = typeof data === 'string' ? data : value
        state.composingText = stripSentinel(raw, sentinel)
        return { action: 'preview', text: state.composingText, resetProxy: false }
      }

      // 组字结束：唯一允许把文本写进 Model 的时刻。
      //
      // 最终文本只从 data / value 重算，**绝不回退 composingText**：用户按 Esc 取消组字时
      // 这两处都是空的（value 可能只剩哨兵），沿用旧的预编辑串等于把用户丢弃的词硬写回去。
      case 'compositionend': {
        const fromData = typeof data === 'string' ? stripSentinel(data, sentinel) : ''
        const fromValue = stripSentinel(value, sentinel)
        const committed = fromData || fromValue
        state.composing = false
        state.composingText = ''
        if (committed.length > 0) return commitText(committed, now)
        return { action: 'clearPreview', resetProxy: true }
      }

      case 'input': {
        // 组字期间（含输入法不报 composition* 只报 isComposing 的实现）一律只预览。
        // 提前提交会和随后的 compositionend 撞成双插。
        if (state.composing || isComposing) {
          state.composing = true
          state.composingText = stripSentinel(value, sentinel)
          return { action: 'preview', text: state.composingText, resetProxy: false }
        }

        if (inputType === 'insertLineBreak' || inputType === 'insertParagraph') {
          state.lastCommitText = ''
          return { action: 'newline', resetProxy: true }
        }

        const stripped = stripSentinel(value, sentinel)

        // Firefox 上屏后会追一发 isComposing:false 的 input，内容与刚提交的整词一模一样
        // （value 里的整词 + 哨兵）。这一发必须吞掉，否则整词被写两遍。
        if (
          stripped.length > 0 &&
          stripped === state.lastCommitText &&
          now - state.lastCommitAt <= dedupWindowMs
        ) {
          state.lastCommitText = ''
          return { action: 'noop', reason: 'trailing-input-dedup', resetProxy: true }
        }

        // Chrome 安卓的竞态补丁：这一发的内容以「刚提交的整词」为前缀、但多出几个字符
        // （典型是 `'ios'` 上屏后 10ms 又来 `'ios;'`）。只把多出来的那截当正文，前缀已进
        // Model，绝不能再写一遍 —— 否则就是「输入符号后跟着旧字母」。
        if (
          state.lastCommitText.length > 0 &&
          now - state.lastCommitAt <= PREFIX_DEDUP_WINDOW_MS &&
          stripped.startsWith(state.lastCommitText) &&
          stripped.length > state.lastCommitText.length
        ) {
          const remainder = stripped.slice(state.lastCommitText.length)
          state.lastCommitText = ''
          const normalizedRemainder = normalizeNewlines(remainder)
          if (normalizedRemainder === '\n') return { action: 'newline', resetProxy: true }
          return { action: 'commit', text: normalizedRemainder, resetProxy: true }
        }

        // 正常直输：proxy 里有正文就整体同步成 Model 的内容。
        if (stripped.length > 0) {
          state.lastCommitText = ''
          const normalized = normalizeNewlines(stripped)
          if (normalized === '\n') return { action: 'newline', resetProxy: true }
          return { action: 'commit', text: normalized, resetProxy: true }
        }

        // 退格：value 掉到哨兵长度以下（默认 '< 2'，即剩一个下划线、或空串）都只算删了一个字符。
        //
        // `!== 'deleteContentForward'` 这一条是为了不让「向前删除」被长度判据截胡：向前删除
        // 同样会把 value 削到只剩一个哨兵，若先命中这里就会变成向左删（光标反向多删一格）。
        if (
          inputType === 'deleteContentBackward' ||
          (inputType !== 'deleteContentForward' && value.length < sentinel.length)
        ) {
          state.lastCommitText = ''
          // 固定 1：某些输入法一次会把两个哨兵字符一起吃掉，按 value 差值算会双删正文。
          return { action: 'deleteLeft', count: 1, resetProxy: true }
        }

        if (inputType === 'deleteContentForward') {
          return { action: 'deleteRight', count: 1, resetProxy: true }
        }

        return { action: 'noop', reason: 'sentinel-unchanged', resetProxy: false }
      }

      // 粘贴整段接管：不经过输入法，直接写 Model，所以三条状态一起清干净。
      case 'paste': {
        state.composing = false
        state.composingText = ''
        state.lastCommitText = ''
        const text = normalizeNewlines(String(data ?? ''))
        if (text.length > 0) return { action: 'paste', text, resetProxy: true }
        return { action: 'noop', reason: 'empty-paste', resetProxy: true }
      }

      // 兜底提交：proxy 长时间不回报事件（输入法卡在组字态）时由适配层超时调用。
      case 'forceFlush': {
        if (!state.composing) {
          return { action: 'noop', reason: 'not-composing', resetProxy: false }
        }
        const committed = stripSentinel(value, sentinel) || state.composingText
        state.composing = false
        state.composingText = ''
        if (committed.length > 0) return commitText(committed, now)
        return { action: 'clearPreview', resetProxy: true }
      }

      default:
        return { action: 'noop', reason: 'unknown-event', resetProxy: false }
    }
  }

  /** @returns {SentinelState} */
  function getState() {
    return { ...state }
  }

  function reset() {
    state.composing = false
    state.composingText = ''
    state.lastCommitText = ''
    state.lastCommitAt = -Infinity
  }

  return { handle, getState, reset }
}
