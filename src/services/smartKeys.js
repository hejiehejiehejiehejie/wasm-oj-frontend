import { shallowRef } from 'vue'
import { getSmartKeysProfile } from './smartKeysProfile.js'

/**
 * 触屏编码快捷栏的「三层融合智能推荐键」引擎：
 *   1. 通用语法先验（多行词法扫描 + 括号栈 + 一步跳出闭合符 + 常见 STL/算法函数先验）；
 *   2. 个人语料统计档案（smartKeysProfile：自动学习工作区 + 手动导入的历史代码习惯）；
 *   3. 当前文件即时符号表（实时抽取本文件刚定义的函数 / Lambda / 函数式宏 / 模板名）。
 *
 * 刻意不依赖 WASM / 远端接口：单次推理耗时 < 0.3ms，完全离线；
 * 返回固定数量（默认 3 个）推荐项，槽位恒定不抖动，后面常规符号保持原位不破坏肌肉记忆。
 */

const DEFAULT_COUNT = 3
const LIVE_SCAN_MAX_CHARS = 24000

const CPP_TEMPLATES = new Set([
  'vector',
  'pair',
  'map',
  'unordered_map',
  'set',
  'unordered_set',
  'multiset',
  'multimap',
  'priority_queue',
  'queue',
  'stack',
  'deque',
  'array',
  'tuple',
  'bitset',
  'list',
  'forward_list',
  'function',
  'optional',
  'shared_ptr',
  'unique_ptr',
  'weak_ptr',
  'complex',
  'template',
  'static_cast',
  'dynamic_cast',
  'const_cast',
  'reinterpret_cast',
])

const CPP_CONTROL_PARENS = new Set(['if', 'for', 'while', 'switch', 'catch'])
const CPP_SEMI_BLOCK_PREFIX = new Set(['struct', 'class', 'enum', 'union'])
const CPP_NAMESPACES = new Set(['std', 'ios', 'ios_base', 'chrono', 'ranges', 'filesystem'])
const CPP_POINTER_HINTS = new Set(['this', 'it', 'ptr'])

// 竞赛与日常 C++ 高频自由函数先验（冷启动下输入 sort / max / lower_bound / printf 等即刻推 `(`）
const CPP_COMMON_FUNCS = new Set([
  'sort',
  'stable_sort',
  'partial_sort',
  'nth_element',
  'reverse',
  'rotate',
  'unique',
  'lower_bound',
  'upper_bound',
  'binary_search',
  'equal_range',
  'min',
  'max',
  'minmax',
  'min_element',
  'max_element',
  'swap',
  'fill',
  'iota',
  'accumulate',
  'count',
  'count_if',
  'find',
  'find_if',
  'next_permutation',
  'prev_permutation',
  'copy',
  'merge',
  'memset',
  'memcpy',
  'memcmp',
  'printf',
  'scanf',
  'puts',
  'getchar',
  'putchar',
  'getline',
  'stoi',
  'stoll',
  'stod',
  'to_string',
  'abs',
  'llabs',
  'fabs',
  'sqrt',
  'cbrt',
  'pow',
  'log',
  'log2',
  'log10',
  'ceil',
  'floor',
  'round',
  'gcd',
  'lcm',
  '__gcd',
  'make_pair',
  'make_tuple',
  'tie',
  'move',
  'forward',
  'assert',
  'exit',
  'sizeof',
  'decltype',
  '__builtin_popcount',
  '__builtin_popcountll',
  '__builtin_clz',
  '__builtin_clzll',
  '__builtin_ctz',
  '__builtin_ctzll',
])

// `.` / `->` 后的高频 STL 成员方法先验
const CPP_COMMON_METHODS = new Set([
  'begin',
  'end',
  'rbegin',
  'rend',
  'size',
  'length',
  'empty',
  'clear',
  'push_back',
  'pop_back',
  'push_front',
  'pop_front',
  'emplace',
  'emplace_back',
  'push',
  'pop',
  'top',
  'front',
  'back',
  'insert',
  'erase',
  'find',
  'count',
  'contains',
  'lower_bound',
  'upper_bound',
  'resize',
  'reserve',
  'assign',
  'shrink_to_fit',
  'substr',
  'c_str',
  'append',
  'compare',
  'swap',
  'tie',
  'sync_with_stdio',
  'fill',
  'set',
  'reset',
  'flip',
  'test',
  'any',
  'none',
  'all',
])

const CPP_MEMBER_FIELDS = new Set(['first', 'second'])

const CPP_NON_CALL_KEYWORDS = new Set([
  'int',
  'long',
  'short',
  'signed',
  'unsigned',
  'void',
  'bool',
  'char',
  'double',
  'float',
  'auto',
  'const',
  'constexpr',
  'static',
  'inline',
  'return',
  'break',
  'continue',
  'goto',
  'struct',
  'class',
  'enum',
  'union',
  'using',
  'namespace',
  'typedef',
  'else',
  'do',
  'try',
  'case',
  'default',
  'public',
  'private',
  'protected',
  'true',
  'false',
  'nullptr',
])

const PYTHON_COMMON_FUNCS = new Set([
  'print',
  'len',
  'range',
  'enumerate',
  'zip',
  'map',
  'filter',
  'sorted',
  'reversed',
  'sum',
  'min',
  'max',
  'abs',
  'int',
  'str',
  'float',
  'list',
  'dict',
  'set',
  'tuple',
  'input',
  'open',
  'any',
  'all',
  'isinstance',
  'bisect_left',
  'bisect_right',
  'heappush',
  'heappop',
  'heapify',
  'gcd',
  'comb',
  'perm',
  'sqrt',
])

const PYTHON_COMMON_METHODS = new Set([
  'append',
  'pop',
  'extend',
  'sort',
  'reverse',
  'split',
  'strip',
  'join',
  'replace',
  'find',
  'count',
  'index',
  'get',
  'keys',
  'values',
  'items',
  'update',
  'add',
  'remove',
  'discard',
  'clear',
  'copy',
  'lower',
  'upper',
  'startswith',
  'endswith',
  'read',
  'readline',
  'write',
])

const FALLBACKS = {
  cpp: [';', '(', '{', ')', '}', '=', '[', '.', ','],
  python: [':', '(', '[', '=', ',', ')', ']', '.'],
  markdown: ['$', '`', '#', '-', '(', '['],
}

const PRIOR_RANK_SCORES = [10, 7.5, 5.5, 4, 2.8, 1.8]
const LIVE_SYMBOL_BOOST = 14
const WORD_PROFILE_WEIGHT = 8.5
const CTX_PROFILE_WEIGHT = 3.4

function textKey(text, label = text) {
  return {
    id: `text:${text}`,
    label,
    payload: { type: 'text', text },
  }
}

function jumpKey(chars, label, append = '') {
  return {
    id: `jump:${chars}:${append}`,
    label,
    payload: append ? { type: 'jumpOut', chars, append } : { type: 'jumpOut', chars },
  }
}

function tabKey(label = 'Tab') {
  return {
    id: 'action:tab',
    label,
    payload: { type: 'tab' },
  }
}

function outdentKey(label = '⇤') {
  return {
    id: 'command:outdent',
    label,
    payload: { type: 'command', id: 'outdent' },
  }
}

/** 视觉缩进宽度：空格记 1，制表符记 4（与编辑器 tabSize 默认一致）。 */
function indentWidth(line) {
  let width = 0
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === ' ') width += 1
    else if (ch === '\t') width += 4
    else break
  }
  return width
}

/**
 * 光标所在行的**上一条非空行**（跳过中间纯空行）；没有则返回空串。
 * @param {string} beforeText
 * @returns {string}
 */
function prevNonEmptyLineOf(beforeText) {
  const lastNl = beforeText.lastIndexOf('\n')
  if (lastNl < 0) return ''
  let end = lastNl
  while (end > 0) {
    const start = beforeText.lastIndexOf('\n', end - 1)
    const line = beforeText.slice(start + 1, end)
    if (line.trim().length > 0) return line
    end = start
  }
  return ''
}

/**
 * 行首缩进的 Tab 提示分级（2026-12-09「精准版」）。
 *
 * 为什么需要一条**带守卫**的缩进规则：盲写通道的回车走 `trigger('keyboard','type',{text:'\n'})`，
 * Monaco 会照常做上下文自动缩进，所以「回车后缩进已经到位」是常态；只有自动缩进**推不动**
 * 的情形（`:` 结尾、无花括号的控制语句头）才真需要人再按一次 Tab。因此判据里必须有
 * `currentIndent <= prevIndent` 这条守卫 —— 否则就退回「到处是 Tab」的老病。
 *
 * @param {'cpp'|'python'|'markdown'} language
 * @param {string} beforeText
 * @param {string} afterLine
 * @param {boolean} [inBraceBlock] 词法扫描判定「身处未闭合的 `{` 内」（只认代码态，见 scanCpp）
 * @returns {'primary'|'secondary'|null} primary=占第 1 槽；secondary=降权到第 2 槽
 */
function computeIndentTabHint(language, beforeText, afterLine, inBraceBlock = false) {
  const lastNl = beforeText.lastIndexOf('\n')
  const beforeLine = lastNl >= 0 ? beforeText.slice(lastNl + 1) : beforeText
  // 光标前必须是纯空白（还没开始写正文），否则这里压根不是「缩进区」
  if (!/^\s*$/.test(beforeLine)) return null

  const after = afterLine || ''
  const nextCh = after[0] || ''
  const prev = prevNonEmptyLineOf(beforeText)
  if (!prev) return null

  const prevTrim = prev.trim()
  const curIndent = indentWidth(beforeLine)
  const prevIndent = indentWidth(prev)

  // 上一非空行整行是注释（`// {`、`/* …`、`* …`）：它不是一个结构上下文，
  // 结尾的 `{` / `(` 只是注释文字，据此推 Tab 会误报。
  if (/^(?:\/\/|\/\*|\*)/.test(prevTrim)) return null

  // 无花括号的 C/C++ 控制语句头：下一行才是缩进后的语句体
  const braceLessHeader =
    language === 'cpp' &&
    (/^(?:if|for|while|switch)\s*\(.*\)$/.test(prevTrim) || prevTrim === 'else' || prevTrim === 'do')
  const opensBlock = /[{(\[]$/.test(prevTrim) || /:$/.test(prevTrim)

  // 规则 4：确实还差一级缩进 → 占第 1 槽。光标右侧紧跟闭合符时说明用户要去对齐收尾，不推。
  if (
    (opensBlock || braceLessHeader) &&
    curIndent <= prevIndent &&
    !/^[}\])]/.test(nextCh)
  ) {
    return 'primary'
  }

  // 规则 5：块内整体的空行（严格长度为 0）→ 降权到第 2 槽，第 1 槽留给 `}` 之类的收尾符号。
  // 只认「行里一个字符都没有」：手动退格留下的半缩进行（`'  '`）是要退块写 `}` 的，别插话。
  // 「在块内」由词法扫描的括号栈判定，因此整篇不缩进的写法（`prevIndent === 0`）也能命中；
  // 注释 / 字符串里的 `{` 不进栈，不会把顶格的普通行误判成块内。
  if (
    beforeLine === '' &&
    after === '' &&
    (prevIndent > 0 || inBraceBlock) &&
    !/\}$/.test(prevTrim)
  ) {
    return 'secondary'
  }

  return null
}

/**
 * 「补全弹窗开着，但 Tab 值得占一个智能槽吗」。
 *
 * 收紧理由（2026-12-09 真机反馈）：`quickSuggestions` 开着时弹窗几乎每敲一个字母就弹一次，
 * 而原实现「只要可见就推 Tab」，于是 Tab 长期霸占符号黄金槽 —— 用户看到的是「到处都是 Tab」。
 * 现在只保留两种真有收益的情形：
 *
 * 1. 未完成前缀 ≥ 2 字符（`push_b`）：一击 Tab 等于补完一整串，价值远超一个符号键；
 * 2. 成员访问之后（`p.` / `p->` / `a::`）：弹窗是成员列表，接受首项通常正确。
 *
 * 单字符前缀（`f`）弹窗里只是模糊大杂烩，接受首项九成是错的 —— 这种时候让位给符号更重要。
 *
 * @param {string} beforeText
 * @returns {boolean}
 */
function shouldAdvertiseSuggestTab(beforeText) {
  if (lastWordOf(beforeText).length >= 2) return true
  // 成员访问位置（`ans.p` / `it->s` / `std::v`）：弹窗给的是成员列表，
  // 哪怕只敲了一个字母，接受首项也基本正确 —— 这类单字符前缀不能按「模糊杂烩」处理。
  return /(?:\.|->|::)\s*[A-Za-z_][A-Za-z0-9_]*$/.test(beforeText)
}

function isIdentChar(ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch === '_'
}

function lastWordOf(str) {
  const m = /([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(str)
  return m ? m[1] : ''
}

function lastNonSpaceChar(str) {
  for (let i = str.length - 1; i >= 0; i--) {
    const ch = str[i]
    if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') return ch
  }
  return ''
}

function trimEnd(str) {
  return str.replace(/\s+$/, '')
}

// ------------------------------------------------------------ 第三层：当前文件即时符号表
let liveCacheLang = ''
let liveCacheText = ''
let liveCacheResult = { funcs: new Set(), templates: new Set() }

function extractLiveSymbols(language, fullText) {
  if (!fullText || typeof fullText !== 'string') {
    return { funcs: new Set(), templates: new Set() }
  }
  if (language === liveCacheLang && fullText === liveCacheText) {
    return liveCacheResult
  }

  const sample = fullText.length > LIVE_SCAN_MAX_CHARS ? fullText.slice(0, LIVE_SCAN_MAX_CHARS) : fullText
  const funcs = new Set()
  const templates = new Set()

  if (language === 'cpp') {
    // 1) 常规函数定义 / 声明头（跳过 if/for/while/switch/catch/return 等关键字）
    const funcRe =
      /(?:^|[;{}]\s*)(?:(?:inline|static|constexpr|virtual|explicit|unsigned|signed|long|short|const)\s+)*(?:void|int|long|ll|bool|double|float|char|string|auto|size_t|[A-Za-z_]\w*(?:::\w+)*(?:<[^;{}()]*>)?)\s*[*&\s]+([A-Za-z_]\w*)\s*\(/gm
    let m
    while ((m = funcRe.exec(sample)) !== null) {
      const name = m[1]
      if (name && name !== 'main' && !CPP_CONTROL_PARENS.has(name) && !CPP_NON_CALL_KEYWORDS.has(name)) {
        funcs.add(name)
      }
    }
    // 2) Lambda 绑定：`auto dfs = [` 或 `function<...> dfs`
    const lambdaRe = /\bauto\s+([A-Za-z_]\w*)\s*=\s*\[/g
    while ((m = lambdaRe.exec(sample)) !== null) {
      if (m[1]) funcs.add(m[1])
    }
    const stdFuncRe = /\bfunction\s*<[^>]+>\s+([A-Za-z_]\w*)/g
    while ((m = stdFuncRe.exec(sample)) !== null) {
      if (m[1]) funcs.add(m[1])
    }
    // 3) 函数式宏：`#define rep(i, a, b)`
    const macroFnRe = /^#\s*define\s+([A-Za-z_]\w*)\(/gm
    while ((m = macroFnRe.exec(sample)) !== null) {
      if (m[1]) funcs.add(m[1])
    }
    // 4) 模板定义：`template<...> struct/class/using Name`
    const tplRe = /\btemplate\s*<[^>]+>\s*(?:struct|class|using)\s+([A-Za-z_]\w*)/g
    while ((m = tplRe.exec(sample)) !== null) {
      if (m[1]) templates.add(m[1])
    }
  } else if (language === 'python') {
    const defRe = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/gm
    let m
    while ((m = defRe.exec(sample)) !== null) {
      if (m[1]) funcs.add(m[1])
    }
    const pyLambdaRe = /^\s*([A-Za-z_]\w*)\s*=\s*lambda\b/gm
    while ((m = pyLambdaRe.exec(sample)) !== null) {
      if (m[1]) funcs.add(m[1])
    }
  }

  liveCacheLang = language
  liveCacheText = fullText
  liveCacheResult = { funcs, templates }
  return liveCacheResult
}

// ------------------------------------------------------------ 三层分数融合器
function addProfileScores(scoreMap, symMap, weight) {
  if (!symMap || typeof symMap !== 'object') return
  let total = 0
  for (const count of Object.values(symMap)) {
    if (count > 0) total += count
  }
  if (total <= 0) return
  for (const [sym, count] of Object.entries(symMap)) {
    if (!(count > 0)) continue
    const ratio = count / total
    const boost = weight * Math.log1p(count) * ratio
    scoreMap.set(sym, (scoreMap.get(sym) || 0) + boost)
  }
}

function fuseSymbolCandidates({
  pinned = [],
  priors = [],
  boosts = null,
  profileLang = null,
  ctxKey = '',
  wordKey = '',
  memberKey = '',
}) {
  const scoreMap = new Map()
  const orderHint = new Map()
  let seq = 0

  for (let i = 0; i < priors.length; i++) {
    const sym = priors[i]
    const base = PRIOR_RANK_SCORES[i] ?? 1.2
    scoreMap.set(sym, (scoreMap.get(sym) || 0) + base)
    if (!orderHint.has(sym)) orderHint.set(sym, seq++)
  }

  if (boosts) {
    for (const [sym, delta] of Object.entries(boosts)) {
      scoreMap.set(sym, (scoreMap.get(sym) || 0) + delta)
      if (!orderHint.has(sym)) orderHint.set(sym, seq++)
    }
  }

  if (profileLang) {
    if (ctxKey && profileLang.ctx?.[ctxKey]) {
      addProfileScores(scoreMap, profileLang.ctx[ctxKey], CTX_PROFILE_WEIGHT)
    }
    if (memberKey && profileLang.member?.[memberKey]) {
      addProfileScores(scoreMap, profileLang.member[memberKey], WORD_PROFILE_WEIGHT)
    } else if (wordKey && profileLang.word?.[wordKey]) {
      addProfileScores(scoreMap, profileLang.word[wordKey], WORD_PROFILE_WEIGHT)
    }
  }

  const ranked = [...scoreMap.entries()]
    .sort((a, b) => {
      if (Math.abs(b[1] - a[1]) > 1e-6) return b[1] - a[1]
      return (orderHint.get(a[0]) ?? 999) - (orderHint.get(b[0]) ?? 999)
    })
    .map(([sym]) => textKey(sym))

  return [...pinned, ...ranked]
}

// ------------------------------------------------------------ C / C++ 词法扫描与推理
function scanCpp(beforeText) {
  let state = 'code'
  const stack = []
  let stmt = ''
  let lastClosedBraceNeedsSemi = false
  let lastClosedParenPrefix = null
  let prevTokenWord = ''
  let prevNonSpace = ''
  let inPreproc = false
  let stmtHasStructLike = false
  let stmtHasEquals = false

  const n = beforeText.length
  for (let i = 0; i < n; i++) {
    const ch = beforeText[i]
    const next = i + 1 < n ? beforeText[i + 1] : ''

    if (state === 'lineComment') {
      if (ch === '\n') {
        state = 'code'
        inPreproc = false
      }
      continue
    }
    if (state === 'blockComment') {
      if (ch === '*' && next === '/') {
        state = 'code'
        i++
      }
      continue
    }
    if (state === 'doubleQuote' || state === 'singleQuote') {
      const quote = state === 'doubleQuote' ? '"' : "'"
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === quote) {
        state = 'code'
        stmt += quote
        prevNonSpace = quote
        prevTokenWord = ''
        lastClosedBraceNeedsSemi = false
        lastClosedParenPrefix = null
      } else if (ch === '\n' && state === 'singleQuote') {
        state = 'code'
      }
      continue
    }

    if (ch === '/' && next === '/') {
      state = 'lineComment'
      i++
      continue
    }
    if (ch === '/' && next === '*') {
      state = 'blockComment'
      i++
      continue
    }
    if (ch === '"') {
      state = 'doubleQuote'
      stmt += '"'
      prevNonSpace = '"'
      prevTokenWord = ''
      lastClosedBraceNeedsSemi = false
      lastClosedParenPrefix = null
      continue
    }
    if (ch === "'") {
      state = 'singleQuote'
      stmt += "'"
      prevNonSpace = "'"
      prevTokenWord = ''
      lastClosedBraceNeedsSemi = false
      lastClosedParenPrefix = null
      continue
    }

    if (ch === '\n') {
      if (inPreproc && prevNonSpace !== '\\') {
        inPreproc = false
        stmt = ''
        stmtHasStructLike = false
        stmtHasEquals = false
      } else if (stmt.length > 0 && !stmt.endsWith(' ')) {
        stmt += ' '
      }
      continue
    }

    if (ch === ' ' || ch === '\t' || ch === '\r') {
      if (stmt.length > 0 && !stmt.endsWith(' ')) stmt += ' '
      continue
    }

    if (ch === '#' && (i === 0 || beforeText[i - 1] === '\n' || /^\s*$/.test(stmt))) {
      inPreproc = true
    }

    if (isIdentChar(ch)) {
      let end = i + 1
      while (end < n && isIdentChar(beforeText[end])) end++
      const word = beforeText.slice(i, end)
      stmt += word
      prevTokenWord = word
      prevNonSpace = word[word.length - 1]
      if (CPP_SEMI_BLOCK_PREFIX.has(word) && stack.every((f) => f.open === '{')) {
        stmtHasStructLike = true
      }
      lastClosedBraceNeedsSemi = false
      lastClosedParenPrefix = null
      i = end - 1
      continue
    }

    lastClosedBraceNeedsSemi = false
    lastClosedParenPrefix = null

    if (
      ch === '=' &&
      next !== '=' &&
      prevNonSpace !== '=' &&
      prevNonSpace !== '!' &&
      prevNonSpace !== '<' &&
      prevNonSpace !== '>'
    ) {
      if (stack.every((f) => f.open === '{')) stmtHasEquals = true
    }

    if (ch === '(' || ch === '[') {
      stack.push({ open: ch, prefix: prevTokenWord, semicolons: 0, needsSemi: false })
      stmt += ch
    } else if (ch === '{') {
      const needsSemi = stmtHasStructLike || stmtHasEquals || prevNonSpace === '='
      stack.push({ open: '{', prefix: prevTokenWord, semicolons: 0, needsSemi })
      stmt = ''
      stmtHasStructLike = false
      stmtHasEquals = false
    } else if (ch === '<') {
      const top = stack[stack.length - 1]
      const isTemplateOpen =
        next !== '<' &&
        next !== '=' &&
        (CPP_TEMPLATES.has(prevTokenWord) || top?.open === '<')
      if (isTemplateOpen) {
        stack.push({ open: '<', prefix: prevTokenWord, semicolons: 0, needsSemi: false })
      }
      stmt += ch
    } else if (ch === ')') {
      let popped = null
      while (stack.length > 0 && stack[stack.length - 1].open === '<') stack.pop()
      if (stack.length > 0 && stack[stack.length - 1].open === '(') {
        popped = stack.pop()
      }
      lastClosedParenPrefix = popped ? popped.prefix : ''
      stmt += ch
    } else if (ch === ']') {
      while (stack.length > 0 && stack[stack.length - 1].open === '<') stack.pop()
      if (stack.length > 0 && stack[stack.length - 1].open === '[') stack.pop()
      stmt += ch
    } else if (ch === '}') {
      let popped = null
      while (stack.length > 0 && stack[stack.length - 1].open !== '{') stack.pop()
      if (stack.length > 0 && stack[stack.length - 1].open === '{') {
        popped = stack.pop()
      }
      lastClosedBraceNeedsSemi = Boolean(popped?.needsSemi)
      stmt = ''
      stmtHasStructLike = false
      stmtHasEquals = false
    } else if (ch === '>') {
      if (stack.length > 0 && stack[stack.length - 1].open === '<' && prevNonSpace !== '-') {
        stack.pop()
      }
      stmt += ch
    } else if (ch === ';') {
      const top = stack[stack.length - 1]
      if (top && top.open === '(') {
        top.semicolons += 1
        stmt += ch
      } else {
        while (stack.length > 0 && stack[stack.length - 1].open === '<') stack.pop()
        stmt = ''
        stmtHasStructLike = false
        stmtHasEquals = false
      }
    } else {
      stmt += ch
    }

    prevNonSpace = ch
    prevTokenWord = ''
  }

  const lastNl = beforeText.lastIndexOf('\n')
  const currentLineRaw = lastNl >= 0 ? beforeText.slice(lastNl + 1) : beforeText

  return {
    state,
    stack,
    stmt: stmt.trim(),
    lastClosedBraceNeedsSemi,
    lastClosedParenPrefix,
    currentLineRaw,
  }
}

function predictCpp(beforeText, afterLine, live, profileLang) {
  const {
    state,
    stack,
    stmt,
    lastClosedBraceNeedsSemi,
    lastClosedParenPrefix,
    currentLineRaw,
  } = scanCpp(beforeText)
  const pinned = []
  const top = stack[stack.length - 1] ?? null
  const after = afterLine || ''
  const nextCh = after[0] || ''

  // 1) 注释内（硬语法场景，不混统计）
  if (state === 'blockComment') {
    if (after.startsWith('*/')) pinned.push(jumpKey(2, '→*/'))
    else pinned.push(textKey('*/'))
    pinned.push(textKey('*'), textKey('//'))
    return pinned
  }
  if (state === 'lineComment') {
    return [textKey('->'), textKey('<='), textKey('(')]
  }

  // 2) 字符串 / 字符字面量内（硬语法场景）
  if (state === 'doubleQuote') {
    if (nextCh === '"') pinned.push(jumpKey(1, '→"'))
    pinned.push(textKey('\\n'), textKey('\\'), textKey('"'))
    return pinned
  }
  if (state === 'singleQuote') {
    if (nextCh === "'") pinned.push(jumpKey(1, "→'"))
    pinned.push(textKey('\\n'), textKey('\\'), textKey("'"))
    return pinned
  }

  // 3) 一步跳出紧邻闭合符（固定前置）
  const canAppendSemiAfterParen =
    nextCh === ')' &&
    top?.open === '(' &&
    !CPP_CONTROL_PARENS.has(top.prefix) &&
    after[1] !== ';' &&
    after[1] !== ')' &&
    after[1] !== ',' &&
    after[1] !== '.'

  if (nextCh === ')') {
    pinned.push(jumpKey(1, '→)'))
    if (canAppendSemiAfterParen) pinned.push(jumpKey(1, ');', ';'))
  } else if (nextCh === ']') {
    pinned.push(jumpKey(1, '→]'))
  } else if (nextCh === '>' && top?.open === '<') {
    pinned.push(jumpKey(1, '→>'))
  } else if (nextCh === '}' && /^\s*[^}\s]/.test(currentLineRaw)) {
    pinned.push(jumpKey(1, '→}'))
  }

  // 4) 刚闭合需要分号的 struct / class / enum / union / 初始化块
  if (lastClosedBraceNeedsSemi) {
    return [...pinned, textKey(';'), textKey(','), textKey('(')]
  }

  // 5) 预处理指令行
  const preprocTrim = currentLineRaw.trimStart()
  if (preprocTrim.startsWith('#')) {
    if (/^#\s*include\b/.test(preprocTrim)) {
      if (nextCh === '>') pinned.push(jumpKey(1, '→>'))
      if (!/[<"]/.test(preprocTrim)) pinned.push(textKey('<'), textKey('"'), textKey('>'))
      else pinned.push(textKey('>'), textKey('/'), textKey('.'))
    } else if (/^#\s*define\b/.test(preprocTrim)) {
      pinned.push(textKey('('), textKey(')'), textKey('\\'))
    } else {
      pinned.push(textKey('<'), textKey('"'), textKey('_'))
    }
    return pinned
  }

  const trimmedStmt = trimEnd(stmt)
  const word = lastWordOf(trimmedStmt)
  const tailCh = lastNonSpaceChar(trimmedStmt)
  const isMemberAccess = Boolean(word && /(?:->|\.)\s*[A-Za-z_]\w*$/.test(trimmedStmt))
  const isBareStmtIdent = Boolean(word && /^[A-Za-z_]\w*$/.test(trimmedStmt))

  // 当前文件即时符号加成（第三层）
  const liveBoosts = {}
  if (word && !isMemberAccess) {
    if (live.funcs.has(word)) liveBoosts['('] = LIVE_SYMBOL_BOOST
    if (live.templates.has(word)) liveBoosts['<'] = LIVE_SYMBOL_BOOST
  }

  // 6) 模板参数 `<...` 内部
  if (top?.open === '<') {
    return fuseSymbolCandidates({
      pinned,
      priors: ['>', ',', '<'],
      boosts: liveBoosts,
      profileLang,
      wordKey: isMemberAccess ? '' : word,
    })
  }

  // 7) `for (...)` 头部内按分号数推演
  if (top?.open === '(' && top.prefix === 'for') {
    const semiIdx = Math.min(2, top.semicolons)
    let priors
    if (semiIdx === 0) {
      priors = trimmedStmt.includes('=') ? [';', ',', '='] : ['=', ';', ':']
    } else if (semiIdx === 1) {
      const afterFirstSemi = trimmedStmt.slice(trimmedStmt.lastIndexOf(';') + 1)
      priors = /[<>!=]/.test(afterFirstSemi) ? [';', '&&', '('] : ['<', '<=', ';']
    } else {
      priors = word ? ['++', '+=', ')'] : [')', '+=', '++']
    }
    return fuseSymbolCandidates({
      pinned,
      priors,
      boosts: liveBoosts,
      profileLang,
      ctxKey: `inFor:${semiIdx}`,
    })
  }

  // 8) 刚闭合的 `)`（如 `if (...)`、`for (...)`、`int solve()`）
  if (lastClosedParenPrefix !== null) {
    if (CPP_CONTROL_PARENS.has(lastClosedParenPrefix)) {
      return [...pinned, textKey('{'), textKey('&&'), textKey(';')]
    }
    const looksLikeFuncHeader =
      /^(?:(?:inline|static|constexpr|virtual|explicit|unsigned|signed|long|short|const)\s+)*[A-Za-z_][\w:<>]*[\s*&]+[A-Za-z_]\w*\s*\(/.test(
        trimmedStmt,
      ) && !/^(?:return|cout|cin|cerr)\b/.test(trimmedStmt)
    if (looksLikeFuncHeader) {
      return [...pinned, textKey('{'), textKey(';'), textKey('->')]
    }
    return fuseSymbolCandidates({
      pinned,
      priors: [';', '.', '{'],
      profileLang,
      ctxKey: 'afterCloseParen',
    })
  }

  // 9) 成员访问（`.method|` / `->method|`）— 优先于外层括弧通用规则，确保 `sort(a.begin|` 立刻推 `(`
  if (isMemberAccess) {
    if (CPP_COMMON_METHODS.has(word)) {
      return fuseSymbolCandidates({
        pinned,
        priors: ['(', ';', ',', '.'],
        profileLang,
        ctxKey: 'member:afterDot',
        memberKey: word,
      })
    }
    if (CPP_MEMBER_FIELDS.has(word)) {
      return fuseSymbolCandidates({
        pinned,
        priors: [',', ';', '=', '=='],
        profileLang,
        ctxKey: 'member:afterDot',
        memberKey: word,
      })
    }
    return fuseSymbolCandidates({
      pinned,
      priors: ['(', ',', ';', '='],
      profileLang,
      ctxKey: 'member:afterDot',
      memberKey: word,
    })
  }

  // 10) 关键字 / 模板容器 / 命名空间 / 指针习惯名 / 常见自由函数
  if (CPP_CONTROL_PARENS.has(word)) {
    return [...pinned, textKey('('), textKey('{'), textKey(';')]
  }
  if (word === 'else' || word === 'do' || word === 'try') {
    return [...pinned, textKey('{'), textKey('('), textKey(';')]
  }
  if (CPP_TEMPLATES.has(word)) {
    return fuseSymbolCandidates({
      pinned,
      priors: ['<', '(', '::'],
      boosts: liveBoosts,
      profileLang,
      wordKey: word,
    })
  }
  if (CPP_NAMESPACES.has(word)) {
    return [...pinned, textKey('::'), textKey('.'), textKey('(')]
  }
  if (CPP_POINTER_HINTS.has(word)) {
    return fuseSymbolCandidates({
      pinned,
      priors: ['->', '.', '='],
      profileLang,
      wordKey: word,
    })
  }
  if (word && (CPP_COMMON_FUNCS.has(word) || live.funcs.has(word))) {
    return fuseSymbolCandidates({
      pinned,
      priors: ['(', ';', ',', '<'],
      boosts: liveBoosts,
      profileLang,
      wordKey: word,
    })
  }
  if (word && live.templates.has(word)) {
    return fuseSymbolCandidates({
      pinned,
      priors: ['<', '(', '::'],
      boosts: liveBoosts,
      profileLang,
      wordKey: word,
    })
  }

  // 11) `if (...)` / `while (...)` 条件内部
  if (top?.open === '(' && (top.prefix === 'if' || top.prefix === 'while')) {
    const afterVal = Boolean(word || tailCh === ')' || tailCh === ']')
    return fuseSymbolCandidates({
      pinned,
      priors: afterVal ? ['==', '<', '&&', '<='] : ['(', '!', '['],
      boosts: liveBoosts,
      profileLang,
      ctxKey: afterVal ? 'inCond:afterVal' : 'inCond:start',
      wordKey: word,
    })
  }

  // 12) 流输入输出（单行 / 多行 `cin`、`cout`、`cerr`）
  if (!top || top.open === '{') {
    if (/^(?:std::)?cin\b/.test(trimmedStmt)) {
      return fuseSymbolCandidates({
        pinned,
        priors: ['>>', ';', '['],
        profileLang,
        ctxKey: 'afterCin',
      })
    }
    if (/^(?:std::)?(?:cout|cerr)\b/.test(trimmedStmt)) {
      return fuseSymbolCandidates({
        pinned,
        priors: ['<<', ';', '"'],
        profileLang,
        ctxKey: 'afterCout',
      })
    }
  }

  // 13) `[` 下标或普通 `(` 调用内部
  if (top?.open === '[') {
    return fuseSymbolCandidates({
      pinned,
      priors: [']', '+', '-', ','],
      boosts: liveBoosts,
      profileLang,
      ctxKey: 'inIndex:afterVal',
      wordKey: word,
    })
  }
  if (top?.open === '(') {
    const afterVal = Boolean(word || tailCh === ')' || tailCh === ']' || tailCh === '"' || tailCh === "'")
    return fuseSymbolCandidates({
      pinned,
      priors: afterVal ? [',', ')', '[', '.', '('] : ['(', '[', '"'],
      boosts: liveBoosts,
      profileLang,
      ctxKey: afterVal ? 'inCall:afterVal' : 'inCall:start',
      wordKey: word,
    })
  }

  // 14) 普通语句结尾（有正文且不在未闭合 `(`/`[` 内）
  if (trimmedStmt.length > 0) {
    if (isBareStmtIdent && !CPP_NON_CALL_KEYWORDS.has(word)) {
      // 句首孤立标识符（如 `sort|`、`my_func|`、`ans|`）：极少直接接 `;`，优先 `(` / `=` / `[` / `.`
      return fuseSymbolCandidates({
        pinned,
        priors: ['(', '=', '[', '.', ';'],
        boosts: liveBoosts,
        profileLang,
        ctxKey: 'stmtStart:ident',
        wordKey: word,
      })
    }
    if (tailCh === '=' && /^auto\s+[A-Za-z_]\w*\s*=$/.test(trimmedStmt)) {
      // `auto dfs = |`：竞赛高频 Lambda `[&]` 优先，同时融合个人语料
      return fuseSymbolCandidates({
        pinned,
        priors: ['[', '(', '{', '"'],
        profileLang,
        ctxKey: 'afterAutoEq',
      })
    }
    if (word || tailCh === ']' || tailCh === '"' || tailCh === "'") {
      return fuseSymbolCandidates({
        pinned,
        priors: [';', '=', '[', '.', '('],
        boosts: liveBoosts,
        profileLang,
        ctxKey: 'afterVal',
        wordKey: word,
      })
    }
    if (tailCh === '=') {
      return fuseSymbolCandidates({
        pinned,
        priors: ['(', '{', '[', '"'],
        profileLang,
        ctxKey: 'afterEq',
      })
    }
    if (tailCh === '+' || tailCh === '-' || tailCh === ',' || tailCh === ':') {
      return [...pinned, textKey('('), textKey('{'), textKey('"'), textKey(';')]
    }
    return [...pinned, textKey(';'), textKey('('), textKey('{')]
  }

  // 15) 空行 / 块首兜底
  // 块首给 `{`；已在未闭合的 `{` 内时首推 `}` —— 块内此刻要的是收尾，不是再开一层。
  // 这里不推 Tab：缩进由快捷栏固定 Tab 键负责，智能槽只按编排层的规则 4/5 补。
  if (top && top.open === '{') return [...pinned, textKey('}'), textKey('('), textKey(';')]
  return [...pinned, textKey('{'), textKey('('), textKey(';')]
}

// ------------------------------------------------------------ Python 词法扫描与推理
function scanPython(beforeText) {
  let state = 'code' // 'code' | 'comment' | 'sq' | 'dq' | 'tsq' | 'tdq'
  const stack = []
  let lineBuf = ''

  const n = beforeText.length
  for (let i = 0; i < n; i++) {
    const ch = beforeText[i]
    const triple = beforeText.slice(i, i + 3)

    if (state === 'comment') {
      if (ch === '\n') {
        state = 'code'
        if (stack.length === 0) lineBuf = ''
      }
      continue
    }
    if (state === 'tsq' || state === 'tdq') {
      const delim = state === 'tsq' ? "'''" : '"""'
      if (ch === '\\') {
        i++
        continue
      }
      if (triple === delim) {
        state = 'code'
        i += 2
      }
      continue
    }
    if (state === 'sq' || state === 'dq') {
      const quote = state === 'sq' ? "'" : '"'
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === quote || ch === '\n') {
        state = 'code'
        if (ch === '\n' && stack.length === 0) lineBuf = ''
      }
      continue
    }

    if (ch === '#') {
      state = 'comment'
      continue
    }
    if (triple === '"""') {
      state = 'tdq'
      i += 2
      continue
    }
    if (triple === "'''") {
      state = 'tsq'
      i += 2
      continue
    }
    if (ch === '"') {
      state = 'dq'
      lineBuf += ch
      continue
    }
    if (ch === "'") {
      state = 'sq'
      lineBuf += ch
      continue
    }
    if (ch === '\n') {
      if (stack.length === 0) lineBuf = ''
      else lineBuf += ' '
      continue
    }

    if (ch === '(' || ch === '[' || ch === '{') {
      stack.push(ch)
    } else if (
      (ch === ')' && stack[stack.length - 1] === '(') ||
      (ch === ']' && stack[stack.length - 1] === '[') ||
      (ch === '}' && stack[stack.length - 1] === '{')
    ) {
      stack.pop()
    }
    lineBuf += ch
  }

  return { state, stack, lineBuf: lineBuf.trim() }
}

function predictPython(beforeText, afterLine, live, profileLang) {
  const { state, stack, lineBuf } = scanPython(beforeText)
  const pinned = []
  const nextCh = (afterLine || '')[0] || ''
  const top = stack[stack.length - 1] ?? null

  if (state === 'comment') {
    return [textKey('('), textKey(':'), textKey('_')]
  }
  if (state === 'dq' || state === 'sq' || state === 'tdq' || state === 'tsq') {
    const q = state === 'sq' || state === 'tsq' ? "'" : '"'
    if (nextCh === q) pinned.push(jumpKey(1, `→${q}`))
    pinned.push(textKey('\\n'), textKey('{'), textKey(q))
    return pinned
  }

  if (nextCh === ')') {
    pinned.push(jumpKey(1, '→)'))
    if (
      /^(?:(?:async\s+)?def|class|if|elif|while)\b/.test(lineBuf) &&
      (afterLine || '')[1] !== ':'
    ) {
      pinned.push(jumpKey(1, '):', ':'))
    }
  } else if (nextCh === ']') {
    pinned.push(jumpKey(1, '→]'))
  } else if (nextCh === '}') {
    pinned.push(jumpKey(1, '→}'))
  }

  const word = lastWordOf(lineBuf)
  const tailCh = lastNonSpaceChar(lineBuf)
  const isMemberAccess = Boolean(word && /\.\s*[A-Za-z_]\w*$/.test(lineBuf))
  const liveBoosts = {}
  if (word && !isMemberAccess && live.funcs.has(word)) liveBoosts['('] = LIVE_SYMBOL_BOOST

  // 顶层块头 `def name|` 优先 `(`
  if (!top && /^(?:async\s+)?def\s+[A-Za-z_]\w*$/.test(lineBuf)) {
    return [...pinned, textKey('('), textKey(':'), textKey(')')]
  }
  if (
    !top &&
    /^(?:(?:async\s+)?(?:def|for|with)|class|if|elif|while|else|try|except|finally)\b/.test(lineBuf) &&
    !lineBuf.endsWith(':')
  ) {
    return [...pinned, textKey(':'), textKey('('), textKey('=')]
  }

  if (isMemberAccess) {
    const priors = PYTHON_COMMON_METHODS.has(word) ? ['(', ',', ':', '.'] : ['(', '=', ',', '.']
    return fuseSymbolCandidates({
      pinned,
      priors,
      profileLang,
      ctxKey: 'member:afterDot',
      memberKey: word,
    })
  }

  if (word && (PYTHON_COMMON_FUNCS.has(word) || live.funcs.has(word))) {
    return fuseSymbolCandidates({
      pinned,
      priors: ['(', ',', ':'],
      boosts: liveBoosts,
      profileLang,
      wordKey: word,
    })
  }

  if (top === '[') {
    return fuseSymbolCandidates({
      pinned,
      priors: [':', ',', ']'],
      profileLang,
      ctxKey: 'inIndex:afterVal',
      wordKey: word,
    })
  }
  if (top === '{') {
    return [...pinned, textKey(':'), textKey(','), textKey('}')]
  }
  if (top === '(') {
    const afterVal = Boolean(word || tailCh === ')' || tailCh === ']' || tailCh === '"' || tailCh === "'")
    return fuseSymbolCandidates({
      pinned,
      priors: afterVal ? [',', '=', ')', '('] : ['(', '[', '"'],
      boosts: liveBoosts,
      profileLang,
      ctxKey: afterVal ? 'inCall:afterVal' : 'inCall:start',
      wordKey: word,
    })
  }

  if (lineBuf.length > 0) {
    if (tailCh === '=') {
      return fuseSymbolCandidates({
        pinned,
        priors: ['[', '(', '"', '{'],
        profileLang,
        ctxKey: 'afterEq',
      })
    }
    const isBare = Boolean(word && /^[A-Za-z_]\w*$/.test(lineBuf))
    return fuseSymbolCandidates({
      pinned,
      priors: isBare ? ['=', '(', '[', '.'] : ['=', '(', '[', ':'],
      boosts: liveBoosts,
      profileLang,
      ctxKey: isBare ? 'stmtStart:ident' : 'afterVal',
      wordKey: word,
    })
  }
  // 行首缩进不推 Tab（固定 Tab 键已覆盖，Monaco 回车自带缩进）；理由同 predictCpp 的兜底段
  return [...pinned, textKey(':'), textKey('('), textKey('[')]
}

// ------------------------------------------------------------ Markdown 推理
function predictMarkdown(beforeText, afterLine) {
  const out = []
  const after = afterLine || ''
  const nextCh = after[0] || ''
  const lastNl = beforeText.lastIndexOf('\n')
  const line = lastNl >= 0 ? beforeText.slice(lastNl + 1) : beforeText

  let inBlockMath = false
  let inInlineMath = false
  for (let i = 0; i < beforeText.length; i++) {
    if (beforeText[i] === '\\') {
      i++
      continue
    }
    if (beforeText[i] === '$' && beforeText[i + 1] === '$') {
      inBlockMath = !inBlockMath
      i++
    } else if (beforeText[i] === '$' && !inBlockMath) {
      inInlineMath = !inInlineMath
    }
  }

  if (inBlockMath || inInlineMath) {
    if (after.startsWith('$$')) out.push(jumpKey(2, '→$$'))
    else if (nextCh === '$') out.push(jumpKey(1, '→$'))
    out.push(textKey('\\'), textKey('_'), textKey('^'), textKey('{'))
    return out
  }

  if (nextCh === ')') out.push(jumpKey(1, '→)'))
  else if (nextCh === ']') out.push(jumpKey(1, '→]'))
  else if (nextCh === '`') out.push(jumpKey(1, '→`'))

  // 规则 6：光标紧跟行首列表标记（`- ` / `* ` / `1. `）且右侧无正文 → 只贡献 1 个 Tab 槽位。
  // 原实现会硬塞 `\` 与 `$` 并直接 return，等于列表一开头就把三个槽全给缩进/符号，噪音最大。
  if (/^\s*(?:[-*+]|\d+\.)\s+$/.test(line) && after.trim() === '') out.push(tabKey())

  if (/^\s*$/.test(line)) {
    out.push(textKey('#'), textKey('-'), textKey('$'))
    return out
  }
  if (/\[[^\]]*$/.test(line)) {
    out.push(textKey(']'), textKey('('), textKey('`'))
    return out
  }
  out.push(textKey('$'), textKey('`'), textKey('#'))
  return out
}

function isExactKnownWord(lang, word, live, profileLang) {
  if (!word) return false
  if (lang === 'cpp') {
    return (
      CPP_CONTROL_PARENS.has(word) ||
      CPP_TEMPLATES.has(word) ||
      CPP_NAMESPACES.has(word) ||
      CPP_POINTER_HINTS.has(word) ||
      CPP_COMMON_FUNCS.has(word) ||
      CPP_COMMON_METHODS.has(word) ||
      CPP_MEMBER_FIELDS.has(word) ||
      CPP_NON_CALL_KEYWORDS.has(word) ||
      word === 'cin' ||
      word === 'cout' ||
      word === 'cerr' ||
      live.funcs.has(word) ||
      live.templates.has(word) ||
      Boolean(profileLang?.word?.[word] || profileLang?.member?.[word])
    )
  }
  if (lang === 'python') {
    return (
      PYTHON_COMMON_FUNCS.has(word) ||
      PYTHON_COMMON_METHODS.has(word) ||
      live.funcs.has(word) ||
      Boolean(profileLang?.word?.[word] || profileLang?.member?.[word])
    )
  }
  return false
}

/**
 * 预测光标处最可能输入的 `count`（默认 3）个智能按键。
 * 始终去重并用该语言默认兜底项补满，保证返回长度恒等于 `count`。
 */
export function predictSmartKeys({
  language = 'cpp',
  beforeText = '',
  afterLine = '',
  fullText = '',
  profile = null,
  suggestVisible = false,
  inSnippetMode = false,
  hasMultiLineSelection = false,
  count = DEFAULT_COUNT,
} = {}) {
  const lang = language === 'python' || language === 'markdown' ? language : 'cpp'
  const activeProfile = profile ?? getSmartKeysProfile()
  const live = extractLiveSymbols(lang, fullText || beforeText)
  const profileLang = lang === 'python' ? (activeProfile?.python ?? null) : lang === 'cpp' ? (activeProfile?.cpp ?? null) : null

  let candidates
  if (lang === 'python') {
    candidates = predictPython(beforeText, afterLine, live, profileLang)
  } else if (lang === 'markdown') {
    candidates = predictMarkdown(beforeText, afterLine)
  } else {
    candidates = predictCpp(beforeText, afterLine, live, profileLang)
  }

  // 编辑器实时动作信号 —— Tab 只在**它真能省事**的时候占槽（2026-12-09 精准版）：
  // - Snippet 占位符跳转：Tab 是唯一出口，必须占第 1 槽；
  // - 多行选区：Tab 批量缩进，第 2 槽顺带推反缩进 ⇤；
  // - 补全弹窗：仅当「有意义的未完成前缀」或「成员访问之后」；点击这颗 Tab 在弹窗可见时
  //   会执行 `acceptSelectedSuggestion`（见 EditorPane 的 `payload.type === 'tab'` 分支），
  //   所以它对「接受首项基本正确」的弹窗是真有收益的；
  // - 行首缩进：只在自动缩进推不动时补一颗（规则 4 占第 1 槽 / 规则 5 降权到第 2 槽）。
  const leadingActions = []
  let secondaryIndentTab = false
  if (inSnippetMode) {
    leadingActions.push(tabKey())
  } else if (hasMultiLineSelection) {
    leadingActions.push(tabKey(), outdentKey())
  } else if (suggestVisible && shouldAdvertiseSuggestTab(beforeText)) {
    const tailWord = lastWordOf(beforeText)
    if (!isExactKnownWord(lang, tailWord, live, profileLang)) leadingActions.push(tabKey())
  } else {
    // 「是否在块内」交给已有的词法扫描（`scanCpp` 只在代码态压栈，注释与字符串里的
    // `{` 不进栈），不在缩进判据里自己数花括号。
    const inBraceBlock =
      lang === 'cpp' && scanCpp(beforeText).stack.some((item) => item.open === '{')
    const indentHint = computeIndentTabHint(lang, beforeText, afterLine, inBraceBlock)
    if (indentHint === 'primary') leadingActions.push(tabKey())
    else if (indentHint === 'secondary') secondaryIndentTab = true
  }

  const result = []
  const seen = new Set()
  const pushUnique = (item) => {
    if (!item || seen.has(item.label) || result.length >= count) return
    seen.add(item.label)
    result.push(item)
  }

  for (const item of leadingActions) pushUnique(item)
  if (secondaryIndentTab) {
    // 规则 5 的 Tab 只拿第 2 槽：第 1 槽必须留给当前语言的最高优先级符号（块尾的 `}` 等）。
    pushUnique(candidates[0])
    pushUnique(tabKey())
    for (let i = 1; i < candidates.length; i++) pushUnique(candidates[i])
  } else {
    for (const item of candidates) pushUnique(item)
  }
  for (const sym of FALLBACKS[lang]) pushUnique(textKey(sym))
  return result
}

/** 当前聚焦编辑器的智能推荐键（供 App.vue 传给 TouchAccessoryBar） */
export const activeSmartKeys = shallowRef(predictSmartKeys({ language: 'cpp' }))

export function updateActiveSmartKeys(ctx) {
  const next = predictSmartKeys(ctx)
  const prev = activeSmartKeys.value
  if (
    prev.length === next.length &&
    prev.every((item, idx) => item.id === next[idx].id && item.label === next[idx].label)
  ) {
    return
  }
  activeSmartKeys.value = next
}
