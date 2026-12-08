import { shallowRef } from 'vue'

/**
 * 触屏编码快捷栏的「智能推荐键」引擎（纯词法上下文 + 括号栈 + 一步跳出闭合符）。
 *
 * 刻意不依赖 WASM / 远端接口：在光标前最多 ~60 行做一次线性扫描（耗时 < 0.3ms），
 * 维护字符串/注释状态、未闭合括号栈以及跨行拼接的逻辑语句，单行与多行写法同口径识别。
 * 返回固定数量（默认 3 个）推荐项，槽位恒定不抖动，后面常规符号保持原位不破坏肌肉记忆。
 */

const DEFAULT_COUNT = 3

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

const FALLBACKS = {
  cpp: [';', '(', '{', ')', '}', '=', '[', '.', ','],
  python: [':', '(', '[', '=', ',', ')', ']', '.'],
  markdown: ['$', '`', '#', '-', '(', '['],
}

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

/**
 * 线性扫描 C/C++ 光标前文本，算出：
 * - state: 'code' | 'lineComment' | 'blockComment' | 'doubleQuote' | 'singleQuote'
 * - stack: 未闭合括号栈 [{ open, prefix, semicolons, needsSemi }]
 * - stmt: 从最近顶层分界（; / { / }）拼接到光标前的逻辑语句（跨行自动合并）
 * - lastClosedBraceNeedsSemi: 光标是否紧跟在 struct/class/enum/union/= 的闭合 `}` 之后
 * - lastClosedParenPrefix: 光标是否紧跟在 `)` 之后，以及该 `(` 前的关键字（如 if/for/while）
 * - currentLineRaw: 当前行光标前原文（用于识别预处理指令 `#...`）
 */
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

    // code state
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

    // 读取完整标识符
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

    if (ch === '=' && next !== '=' && prevNonSpace !== '=' && prevNonSpace !== '!' && prevNonSpace !== '<' && prevNonSpace !== '>') {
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
        // 顶层或块内语句结束，清空逻辑语句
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

function predictCpp(beforeText, afterLine) {
  const {
    state,
    stack,
    stmt,
    lastClosedBraceNeedsSemi,
    lastClosedParenPrefix,
    currentLineRaw,
  } = scanCpp(beforeText)
  const out = []
  const top = stack[stack.length - 1] ?? null
  const after = afterLine || ''
  const nextCh = after[0] || ''

  // 1) 注释内
  if (state === 'blockComment') {
    if (after.startsWith('*/')) out.push(jumpKey(2, '→*/'))
    else out.push(textKey('*/'))
    out.push(textKey('*'), textKey('//'))
    return out
  }
  if (state === 'lineComment') {
    out.push(textKey('->'), textKey('<='), textKey('('))
    return out
  }

  // 2) 字符串 / 字符字面量内
  if (state === 'doubleQuote') {
    if (nextCh === '"') out.push(jumpKey(1, '→"'))
    out.push(textKey('\\n'), textKey('\\'), textKey('"'))
    return out
  }
  if (state === 'singleQuote') {
    if (nextCh === "'") out.push(jumpKey(1, "→'"))
    out.push(textKey('\\n'), textKey('\\'), textKey("'"))
    return out
  }

  // 3) 一步跳出紧邻闭合符（仅在光标左侧紧接闭合符时前置）
  const canAppendSemiAfterParen =
    nextCh === ')' &&
    top?.open === '(' &&
    !CPP_CONTROL_PARENS.has(top.prefix) &&
    after[1] !== ';' &&
    after[1] !== ')' &&
    after[1] !== ',' &&
    after[1] !== '.'

  if (nextCh === ')') {
    out.push(jumpKey(1, '→)'))
    if (canAppendSemiAfterParen) out.push(jumpKey(1, ');', ';'))
  } else if (nextCh === ']') {
    out.push(jumpKey(1, '→]'))
  } else if (nextCh === '>' && top?.open === '<') {
    out.push(jumpKey(1, '→>'))
  } else if (nextCh === '}' && /^\s*[^}\s]/.test(currentLineRaw)) {
    out.push(jumpKey(1, '→}'))
  }

  // 4) 刚闭合需要分号的 struct / class / enum / union / 初始化块
  if (lastClosedBraceNeedsSemi) {
    out.push(textKey(';'), textKey(','), textKey('('))
    return out
  }

  // 5) 预处理指令行
  const preprocTrim = currentLineRaw.trimStart()
  if (preprocTrim.startsWith('#')) {
    if (/^#\s*include\b/.test(preprocTrim)) {
      if (nextCh === '>') out.push(jumpKey(1, '→>'))
      if (!/[<"]/.test(preprocTrim)) out.push(textKey('<'), textKey('"'), textKey('>'))
      else out.push(textKey('>'), textKey('/'), textKey('.'))
    } else if (/^#\s*define\b/.test(preprocTrim)) {
      out.push(textKey('('), textKey(')'), textKey('\\'))
    } else {
      out.push(textKey('<'), textKey('"'), textKey('_'))
    }
    return out
  }

  const trimmedStmt = trimEnd(stmt)
  const word = lastWordOf(trimmedStmt)
  const tailCh = lastNonSpaceChar(trimmedStmt)

  // 6) 模板参数 `<...` 内部
  if (top?.open === '<') {
    out.push(textKey('>'), textKey(','), textKey('<'))
    return out
  }

  // 7) `for (...)` 头部内按分号数推演
  if (top?.open === '(' && top.prefix === 'for') {
    if (top.semicolons === 0) {
      if (trimmedStmt.includes('=')) out.push(textKey(';'), textKey(','), textKey('='))
      else out.push(textKey('='), textKey(';'), textKey(':'))
    } else if (top.semicolons === 1) {
      const afterFirstSemi = trimmedStmt.slice(trimmedStmt.lastIndexOf(';') + 1)
      if (/[<>!=]/.test(afterFirstSemi)) out.push(textKey(';'), textKey('&&'), textKey('('))
      else out.push(textKey('<'), textKey('<='), textKey(';'))
    } else {
      if (word) out.push(textKey('++'), textKey('+='), textKey(')'))
      else out.push(textKey(')'), textKey('+='), textKey('++'))
    }
    return out
  }

  // 8) `if (...)` / `while (...)` 条件内部
  if (top?.open === '(' && (top.prefix === 'if' || top.prefix === 'while')) {
    if (word || tailCh === ')' || tailCh === ']') {
      out.push(textKey('=='), textKey('<'), textKey('&&'), textKey('<='))
    } else {
      out.push(textKey('('), textKey('!'), textKey('['))
    }
    return out
  }

  // 9) 刚闭合的 `)`（如 `if (...)`、`for (...)`、`int solve()`）
  if (lastClosedParenPrefix !== null) {
    if (CPP_CONTROL_PARENS.has(lastClosedParenPrefix)) {
      out.push(textKey('{'), textKey('&&'), textKey(';'))
      return out
    }
    // 像函数声明/定义头（前文无 `=`、非 return、非流操作）优先推 `{`，调用语句优先推 `;`
    const looksLikeFuncHeader =
      /^(?:(?:inline|static|constexpr|virtual|explicit|unsigned|signed|long|short|const)\s+)*[A-Za-z_][\w:<>]*[\s*&]+[A-Za-z_]\w*\s*\(/.test(
        trimmedStmt,
      ) && !/^(?:return|cout|cin|cerr)\b/.test(trimmedStmt)
    if (looksLikeFuncHeader) {
      out.push(textKey('{'), textKey(';'), textKey('->'))
    } else {
      out.push(textKey(';'), textKey('.'), textKey('{'))
    }
    return out
  }

  // 10) 流输入输出（单行 / 多行 `cin`、`cout`、`cerr`）
  if (!top || top.open === '{') {
    if (/^(?:std::)?cin\b/.test(trimmedStmt)) {
      out.push(textKey('>>'), textKey(';'), textKey('['))
      return out
    }
    if (/^(?:std::)?(?:cout|cerr)\b/.test(trimmedStmt)) {
      out.push(textKey('<<'), textKey(';'), textKey('"'))
      return out
    }
  }

  // 11) 关键字 / 模板容器 / 命名空间 / 指针习惯名
  if (CPP_CONTROL_PARENS.has(word)) {
    out.push(textKey('('), textKey('{'), textKey(';'))
    return out
  }
  if (word === 'else' || word === 'do' || word === 'try') {
    out.push(textKey('{'), textKey('('), textKey(';'))
    return out
  }
  if (CPP_TEMPLATES.has(word)) {
    out.push(textKey('<'), textKey('('), textKey('::'))
    return out
  }
  if (CPP_NAMESPACES.has(word)) {
    out.push(textKey('::'), textKey('.'), textKey('('))
    return out
  }
  if (CPP_POINTER_HINTS.has(word)) {
    out.push(textKey('->'), textKey('.'), textKey('='))
    return out
  }

  // 12) `[` 下标或普通 `(` 调用内部
  if (top?.open === '[') {
    out.push(textKey(']'), textKey('+'), textKey('-'), textKey(','))
    return out
  }
  if (top?.open === '(') {
    if (word || tailCh === ')' || tailCh === ']' || tailCh === '"' || tailCh === "'") {
      out.push(textKey(','), textKey(')'), textKey('['), textKey('.'))
    } else {
      out.push(textKey('('), textKey('['), textKey('"'))
    }
    return out
  }

  // 13) 普通语句结尾（有正文且不在未闭合 `(`/`[` 内）
  if (trimmedStmt.length > 0) {
    if (word || tailCh === ']' || tailCh === '"' || tailCh === "'") {
      out.push(textKey(';'), textKey('='), textKey('['), textKey('.'), textKey('('))
    } else if (tailCh === '=' || tailCh === '+' || tailCh === '-' || tailCh === ',' || tailCh === ':') {
      out.push(textKey('('), textKey('{'), textKey('"'), textKey(';'))
    } else {
      out.push(textKey(';'), textKey('('), textKey('{'))
    }
    return out
  }

  // 14) 空行 / 块首兜底
  out.push(textKey('{'), textKey('('), textKey(';'))
  return out
}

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

function predictPython(beforeText, afterLine) {
  const { state, stack, lineBuf } = scanPython(beforeText)
  const out = []
  const nextCh = (afterLine || '')[0] || ''
  const top = stack[stack.length - 1] ?? null

  if (state === 'comment') {
    out.push(textKey('('), textKey(':'), textKey('_'))
    return out
  }
  if (state === 'dq' || state === 'sq' || state === 'tdq' || state === 'tsq') {
    const q = state === 'sq' || state === 'tsq' ? "'" : '"'
    if (nextCh === q) out.push(jumpKey(1, `→${q}`))
    out.push(textKey('\\n'), textKey('{'), textKey(q))
    return out
  }

  if (nextCh === ')') {
    out.push(jumpKey(1, '→)'))
    if (
      /^(?:(?:async\s+)?def|class|if|elif|while)\b/.test(lineBuf) &&
      (afterLine || '')[1] !== ':'
    ) {
      out.push(jumpKey(1, '):', ':'))
    }
  } else if (nextCh === ']') {
    out.push(jumpKey(1, '→]'))
  } else if (nextCh === '}') {
    out.push(jumpKey(1, '→}'))
  }

  if (top === '[') {
    out.push(textKey(':'), textKey(','), textKey(']'))
    return out
  }
  if (top === '{') {
    out.push(textKey(':'), textKey(','), textKey('}'))
    return out
  }
  if (top === '(') {
    out.push(textKey(','), textKey('='), textKey(')'))
    return out
  }

  // 顶层块头语句（def/class/if/elif/for/while/with/else/try/except/finally）
  if (/^(?:async\s+)?def\s+[A-Za-z_]\w*$/.test(lineBuf)) {
    out.push(textKey('('), textKey(':'), textKey(')'))
    return out
  }
  if (
    /^(?:(?:async\s+)?(?:def|for|with)|class|if|elif|while|else|try|except|finally)\b/.test(lineBuf) &&
    !lineBuf.endsWith(':')
  ) {
    out.push(textKey(':'), textKey('('), textKey('='))
    return out
  }

  if (lineBuf.length > 0) {
    out.push(textKey('='), textKey('('), textKey('['), textKey(':'))
  } else {
    out.push(textKey(':'), textKey('('), textKey('['))
  }
  return out
}

function predictMarkdown(beforeText, afterLine) {
  const out = []
  const after = afterLine || ''
  const nextCh = after[0] || ''
  const lastNl = beforeText.lastIndexOf('\n')
  const line = lastNl >= 0 ? beforeText.slice(lastNl + 1) : beforeText

  // 简易判断是否在行内/块级公式内（统计未转义的 $$ 与 $ 奇偶）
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

/**
 * 预测光标处最可能输入的 `count`（默认 3）个智能按键。
 * 始终去重并用该语言默认兜底项补满，保证返回长度恒等于 `count`。
 */
export function predictSmartKeys({
  language = 'cpp',
  beforeText = '',
  afterLine = '',
  count = DEFAULT_COUNT,
} = {}) {
  const lang = language === 'python' || language === 'markdown' ? language : 'cpp'
  let candidates
  if (lang === 'python') candidates = predictPython(beforeText, afterLine)
  else if (lang === 'markdown') candidates = predictMarkdown(beforeText, afterLine)
  else candidates = predictCpp(beforeText, afterLine)

  const result = []
  const seen = new Set()
  const pushUnique = (item) => {
    if (!item || seen.has(item.label) || result.length >= count) return
    seen.add(item.label)
    result.push(item)
  }

  for (const item of candidates) pushUnique(item)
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
