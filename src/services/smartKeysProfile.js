import { ref } from 'vue'
import { BUILTIN_TEMPLATES } from './templates.js'
import { templateForLanguage } from './fileTemplates.js'

/**
 * 个性化触屏符号推荐的本地语料学习与档案存储模块（100% 浏览器本地，零服务端、零源码留存）。
 *
 * 从用户的工作区文件与手动导入的历史代码中提取三类轻量统计：
 * - `ctx[contextKey][sym]`：结构语境（句首孤立标识符、成员访问、`auto x =`、`for`/`if`/调用内等）后的符号分布；
 * - `word[ident][sym]`：个人高频标识符（函数、宏、容器别名，如 `sort`/`pb`/`rep`/`V`）后紧跟的符号分布；
 * - `member[ident][sym]`：`.` / `->` 后成员名（如 `push_back`/`begin`/`first`/`fi`）后紧跟的符号分布。
 *
 * 档案经 Top-K 裁剪与总量指数衰减，序列化体积恒控制在数 KB 内，落盘 `localStorage`。
 */

export const SMART_KEYS_PROFILE_KEY = 'cp.smartKeysProfile'
const LEARNED_HASHES_KEY = 'cp.smartKeysLearnedHashes'

const PROFILE_VERSION = 1
const MAX_WORDS_PER_LANG = 120
const MAX_MEMBERS_PER_LANG = 80
const MAX_SYMS_PER_BUCKET = 6
const MAX_TOKENS_BEFORE_DECAY = 20000
const DECAY_FACTOR = 0.85
const MAX_LEARNED_HASHES = 128
const MIN_CODE_NONSPACE_CHARS = 40
const MAX_FILE_BYTES = 100 * 1024
const MAX_WORKSPACE_FILES = 80

const TRACKABLE_SYMBOLS = new Set([
  '(',
  ')',
  '[',
  ']',
  '{',
  '}',
  '<',
  '>',
  '<=',
  '>=',
  '<<',
  '>>',
  '==',
  '!=',
  '&&',
  '||',
  '++',
  '--',
  '+=',
  '-=',
  '->',
  '::',
  '=',
  ';',
  ',',
  '.',
  ':',
  '"',
  "'",
  '!',
  '&',
  '|',
  '+',
  '-',
  '*',
  '/',
  '%',
])

const TWO_CHAR_OPS = new Set([
  '<<',
  '>>',
  '<=',
  '>=',
  '==',
  '!=',
  '&&',
  '||',
  '++',
  '--',
  '+=',
  '-=',
  '->',
  '::',
])

const CPP_SKIP_WORDS = new Set([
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
  'const',
  'constexpr',
  'static',
  'inline',
  'extern',
  'virtual',
  'explicit',
  'mutable',
  'volatile',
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
  'typename',
  'public',
  'private',
  'protected',
  'if',
  'else',
  'for',
  'while',
  'do',
  'switch',
  'case',
  'default',
  'try',
  'catch',
  'throw',
  'new',
  'delete',
  'true',
  'false',
  'nullptr',
  'auto',
])

const PY_SKIP_WORDS = new Set([
  'def',
  'class',
  'if',
  'elif',
  'else',
  'for',
  'while',
  'in',
  'not',
  'and',
  'or',
  'is',
  'return',
  'yield',
  'break',
  'continue',
  'pass',
  'import',
  'from',
  'as',
  'with',
  'try',
  'except',
  'finally',
  'raise',
  'assert',
  'del',
  'global',
  'nonlocal',
  'lambda',
  'True',
  'False',
  'None',
])

const CPP_CONTROL_PARENS = new Set(['if', 'for', 'while', 'switch', 'catch'])
const CPP_TEMPLATE_HINTS = new Set([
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
  'function',
  'optional',
  'shared_ptr',
  'unique_ptr',
  'template',
])

function createEmptyLangBucket() {
  return { files: 0, tokens: 0, ctx: {}, word: {}, member: {} }
}

function createEmptyProfile() {
  return {
    v: PROFILE_VERSION,
    cpp: createEmptyLangBucket(),
    python: createEmptyLangBucket(),
  }
}

function isIdentStart(ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_'
}

function isIdentPart(ch) {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9')
}

function shouldTrackIdent(ident, language, isMember) {
  if (!ident) return false
  // 跳过单个小写字母（常见循环变量 i/j/k/x/y/a/b/n/m），保留单个大写字母（如 #define V vector / P pair）
  if (ident.length === 1) {
    return ident >= 'A' && ident <= 'Z'
  }
  if (ident.length > 32) return false
  if (isMember) return true
  if (language === 'cpp' && CPP_SKIP_WORDS.has(ident)) return false
  if (language === 'python' && PY_SKIP_WORDS.has(ident)) return false
  return true
}

function inc(table, key, sym, delta = 1) {
  if (!key || !TRACKABLE_SYMBOLS.has(sym)) return
  let bucket = table[key]
  if (!bucket) {
    bucket = Object.create(null)
    table[key] = bucket
  }
  bucket[sym] = (bucket[sym] || 0) + delta
}

function extractCppStats(code) {
  const ctx = Object.create(null)
  const word = Object.create(null)
  const member = Object.create(null)
  let tokens = 0

  let state = 'code' // 'code' | 'lineComment' | 'blockComment' | 'dq' | 'sq'
  let inPreproc = false
  const stack = [] // { open, prefix, semicolons }
  let stmtTokens = 0
  let stmtFirstWord = ''
  let stmtSecondWord = ''
  let prevKind = 'sep' // 'sep' | 'ident' | 'member' | 'op' | 'closeParen' | 'literal'
  let prevWord = ''
  let prevOp = ''
  let prevNonSpace = ''

  const record = (sym, isAssignEq) => {
    if (!TRACKABLE_SYMBOLS.has(sym)) return
    tokens += 1
    const top = stack[stack.length - 1] ?? null

    if (prevKind === 'member') {
      inc(ctx, 'member:afterDot', sym)
      if (shouldTrackIdent(prevWord, 'cpp', true)) inc(member, prevWord, sym)
      return
    }

    if (prevKind === 'ident') {
      if (shouldTrackIdent(prevWord, 'cpp', false)) inc(word, prevWord, sym)
      if (top?.open === '(' && top.prefix === 'for') {
        inc(ctx, `inFor:${Math.min(2, top.semicolons)}`, sym)
      } else if (top?.open === '(' && (top.prefix === 'if' || top.prefix === 'while')) {
        inc(ctx, 'inCond:afterVal', sym)
      } else if (top?.open === '(') {
        inc(ctx, 'inCall:afterVal', sym)
      } else if (top?.open === '[') {
        inc(ctx, 'inIndex:afterVal', sym)
      } else if ((!top || top.open === '{') && stmtFirstWord === 'cin') {
        inc(ctx, 'afterCin', sym)
      } else if ((!top || top.open === '{') && (stmtFirstWord === 'cout' || stmtFirstWord === 'cerr')) {
        inc(ctx, 'afterCout', sym)
      } else if ((!top || top.open === '{') && stmtTokens === 1) {
        inc(ctx, 'stmtStart:ident', sym)
      } else if (!top || top.open === '{') {
        inc(ctx, 'afterVal', sym)
      }
      return
    }

    if (prevKind === 'op' && prevOp === '=' && !isAssignEq) {
      if ((!top || top.open === '{') && stmtFirstWord === 'auto' && stmtSecondWord) {
        inc(ctx, 'afterAutoEq', sym)
      } else {
        inc(ctx, 'afterEq', sym)
      }
      return
    }

    if (prevKind === 'closeParen') {
      inc(ctx, 'afterCloseParen', sym)
      return
    }

    if (prevKind === 'op' && (prevOp === '(' || prevOp === ',')) {
      if (top?.open === '(' && (top.prefix === 'if' || top.prefix === 'while')) {
        inc(ctx, 'inCond:start', sym)
      } else if (top?.open === '(') {
        inc(ctx, 'inCall:start', sym)
      }
    }
  }

  const resetStmt = () => {
    stmtTokens = 0
    stmtFirstWord = ''
    stmtSecondWord = ''
  }

  const n = code.length
  for (let i = 0; i < n; i++) {
    const ch = code[i]
    const next = i + 1 < n ? code[i + 1] : ''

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
    if (state === 'dq' || state === 'sq') {
      const q = state === 'dq' ? '"' : "'"
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === q || (ch === '\n' && state === 'sq')) {
        state = 'code'
        prevKind = 'literal'
        prevWord = ''
        prevOp = ''
        prevNonSpace = q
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

    if (inPreproc) {
      if (ch === '\n' && prevNonSpace !== '\\') {
        inPreproc = false
        resetStmt()
        prevKind = 'sep'
        prevWord = ''
        prevOp = ''
      } else if (ch !== ' ' && ch !== '\t' && ch !== '\r') {
        prevNonSpace = ch
      }
      continue
    }

    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') continue

    if (ch === '#' && (i === 0 || code[i - 1] === '\n' || stmtTokens === 0)) {
      inPreproc = true
      prevNonSpace = '#'
      // 顺手提取函数式宏 `#define NAME(`
      const lineEnd = code.indexOf('\n', i)
      const line = code.slice(i, lineEnd >= 0 ? lineEnd : n)
      const defMatch = /^#\s*define\s+([A-Za-z_]\w*)\(/.exec(line)
      if (defMatch && shouldTrackIdent(defMatch[1], 'cpp', false)) {
        inc(word, defMatch[1], '(')
        tokens += 1
      }
      continue
    }

    if (ch === '"' || ch === "'") {
      record(ch, false)
      state = ch === '"' ? 'dq' : 'sq'
      stmtTokens += 1
      prevNonSpace = ch
      continue
    }

    if (isIdentStart(ch)) {
      let end = i + 1
      while (end < n && isIdentPart(code[end])) end++
      const ident = code.slice(i, end)
      const isMember = prevKind === 'op' && (prevOp === '.' || prevOp === '->')
      stmtTokens += 1
      if (stmtTokens === 1) stmtFirstWord = ident
      else if (stmtTokens === 2) stmtSecondWord = ident
      prevKind = isMember ? 'member' : 'ident'
      prevWord = ident
      prevOp = ''
      prevNonSpace = ident[ident.length - 1]
      i = end - 1
      continue
    }

    if (ch >= '0' && ch <= '9') {
      let end = i + 1
      while (end < n && (isIdentPart(code[end]) || code[end] === '.')) end++
      stmtTokens += 1
      prevKind = 'literal'
      prevWord = ''
      prevOp = ''
      prevNonSpace = code[end - 1]
      i = end - 1
      continue
    }

    const two = ch + next
    const sym = TWO_CHAR_OPS.has(two) ? two : ch
    if (sym.length === 2) i++

    const isAssignEq = sym === '='
    record(sym, isAssignEq)

    if (sym === '(' || sym === '[') {
      stack.push({ open: sym, prefix: prevKind === 'ident' ? prevWord : '', semicolons: 0 })
      stmtTokens += 1
      prevKind = 'op'
      prevOp = sym
    } else if (sym === '{') {
      stack.push({ open: '{', prefix: prevKind === 'ident' ? prevWord : '', semicolons: 0 })
      resetStmt()
      prevKind = 'sep'
      prevOp = '{'
    } else if (sym === '<') {
      const top = stack[stack.length - 1]
      const isTemplateOpen =
        prevKind === 'ident' &&
        (CPP_TEMPLATE_HINTS.has(prevWord) || (prevWord.length === 1 && prevWord >= 'A' && prevWord <= 'Z'))
      if (isTemplateOpen || top?.open === '<') {
        stack.push({ open: '<', prefix: prevWord, semicolons: 0 })
      }
      stmtTokens += 1
      prevKind = 'op'
      prevOp = '<'
    } else if (sym === ')') {
      while (stack.length > 0 && stack[stack.length - 1].open === '<') stack.pop()
      const popped = stack.length > 0 && stack[stack.length - 1].open === '(' ? stack.pop() : null
      const isControl = Boolean(popped && CPP_CONTROL_PARENS.has(popped.prefix))
      stmtTokens += 1
      prevKind = isControl ? 'sep' : 'closeParen'
      prevOp = ')'
    } else if (sym === ']') {
      while (stack.length > 0 && stack[stack.length - 1].open === '<') stack.pop()
      if (stack.length > 0 && stack[stack.length - 1].open === '[') stack.pop()
      stmtTokens += 1
      prevKind = 'literal'
      prevOp = ']'
    } else if (sym === '}') {
      while (stack.length > 0 && stack[stack.length - 1].open !== '{') stack.pop()
      if (stack.length > 0 && stack[stack.length - 1].open === '{') stack.pop()
      resetStmt()
      prevKind = 'sep'
      prevOp = '}'
    } else if (sym === '>') {
      if (stack.length > 0 && stack[stack.length - 1].open === '<') stack.pop()
      stmtTokens += 1
      prevKind = 'op'
      prevOp = '>'
    } else if (sym === ';') {
      const top = stack[stack.length - 1]
      if (top && top.open === '(') {
        top.semicolons += 1
        stmtTokens += 1
      } else {
        while (stack.length > 0 && stack[stack.length - 1].open === '<') stack.pop()
        resetStmt()
      }
      prevKind = 'sep'
      prevOp = ';'
    } else {
      stmtTokens += 1
      prevKind = 'op'
      prevOp = sym
    }

    prevWord = ''
    prevNonSpace = sym[sym.length - 1]
  }

  return { tokens, ctx, word, member }
}

function extractPythonStats(code) {
  const ctx = Object.create(null)
  const word = Object.create(null)
  const member = Object.create(null)
  let tokens = 0

  let state = 'code' // 'code' | 'comment' | 'sq' | 'dq' | 'tsq' | 'tdq'
  const stack = []
  let lineTokens = 0
  let prevKind = 'sep'
  let prevWord = ''
  let prevOp = ''

  const record = (sym, isAssignEq) => {
    if (!TRACKABLE_SYMBOLS.has(sym)) return
    tokens += 1
    const top = stack[stack.length - 1] ?? null

    if (prevKind === 'member') {
      inc(ctx, 'member:afterDot', sym)
      if (shouldTrackIdent(prevWord, 'python', true)) inc(member, prevWord, sym)
      return
    }
    if (prevKind === 'ident') {
      if (shouldTrackIdent(prevWord, 'python', false)) inc(word, prevWord, sym)
      if (top === '(') inc(ctx, 'inCall:afterVal', sym)
      else if (top === '[') inc(ctx, 'inIndex:afterVal', sym)
      else if (!top && lineTokens === 1) inc(ctx, 'stmtStart:ident', sym)
      else if (!top) inc(ctx, 'afterVal', sym)
      return
    }
    if (prevKind === 'op' && prevOp === '=' && !isAssignEq) {
      inc(ctx, 'afterEq', sym)
      return
    }
    if (prevKind === 'op' && (prevOp === '(' || prevOp === ',') && top === '(') {
      inc(ctx, 'inCall:start', sym)
    }
  }

  const n = code.length
  for (let i = 0; i < n; i++) {
    const ch = code[i]
    const next = i + 1 < n ? code[i + 1] : ''
    const triple = code.slice(i, i + 3)

    if (state === 'comment') {
      if (ch === '\n') {
        state = 'code'
        if (stack.length === 0) {
          lineTokens = 0
          prevKind = 'sep'
          prevWord = ''
          prevOp = ''
        }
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
        prevKind = 'literal'
        prevWord = ''
        prevOp = ''
        i += 2
      }
      continue
    }
    if (state === 'sq' || state === 'dq') {
      const q = state === 'sq' ? "'" : '"'
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === q || ch === '\n') {
        state = 'code'
        prevKind = 'literal'
        prevWord = ''
        prevOp = ''
        if (ch === '\n' && stack.length === 0) {
          lineTokens = 0
          prevKind = 'sep'
        }
      }
      continue
    }

    if (ch === '#') {
      state = 'comment'
      continue
    }
    if (ch === '\n') {
      if (stack.length === 0) {
        lineTokens = 0
        prevKind = 'sep'
        prevWord = ''
        prevOp = ''
      }
      continue
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') continue

    if (triple === '"""' || triple === "'''") {
      record(ch, false)
      state = triple === '"""' ? 'tdq' : 'tsq'
      lineTokens += 1
      i += 2
      continue
    }
    if (ch === '"' || ch === "'") {
      record(ch, false)
      state = ch === '"' ? 'dq' : 'sq'
      lineTokens += 1
      continue
    }

    if (isIdentStart(ch)) {
      let end = i + 1
      while (end < n && isIdentPart(code[end])) end++
      const ident = code.slice(i, end)
      const isMember = prevKind === 'op' && prevOp === '.'
      lineTokens += 1
      prevKind = isMember ? 'member' : 'ident'
      prevWord = ident
      prevOp = ''
      i = end - 1
      continue
    }

    if (ch >= '0' && ch <= '9') {
      let end = i + 1
      while (end < n && (isIdentPart(code[end]) || code[end] === '.')) end++
      lineTokens += 1
      prevKind = 'literal'
      prevWord = ''
      prevOp = ''
      i = end - 1
      continue
    }

    const two = ch + next
    const sym = TWO_CHAR_OPS.has(two) ? two : ch
    if (sym.length === 2) i++

    record(sym, sym === '=')
    if (sym === '(' || sym === '[' || sym === '{') {
      stack.push(sym)
    } else if (
      (sym === ')' && stack[stack.length - 1] === '(') ||
      (sym === ']' && stack[stack.length - 1] === '[') ||
      (sym === '}' && stack[stack.length - 1] === '{')
    ) {
      stack.pop()
    }
    lineTokens += 1
    prevKind = sym === ')' || sym === ']' ? 'literal' : 'op'
    prevWord = ''
    prevOp = sym
  }

  return { tokens, ctx, word, member }
}

/**
 * 纯函数：从单份代码提取结构语境与词元符号转移频次（无副作用，可直接用于单元测试）。
 * @param {'cpp' | 'python' | string} language
 * @param {string} code
 */
export function extractCorpusStats(language, code) {
  if (!code || typeof code !== 'string') {
    return { tokens: 0, ctx: {}, word: {}, member: {} }
  }
  const lang = normalizeLang(language)
  if (lang === 'python') return extractPythonStats(code)
  if (lang === 'cpp') return extractCppStats(code)
  return { tokens: 0, ctx: {}, word: {}, member: {} }
}

function normalizeLang(language) {
  if (language === 'python' || language === 'py') return 'python'
  if (language === 'cpp' || language === 'c' || language === 'c++') return 'cpp'
  return ''
}

export function languageFromFilename(name) {
  const lower = String(name || '').toLowerCase()
  if (/\.(cpp|cc|cxx|c|h|hpp|hh|hxx)$/.test(lower)) return 'cpp'
  if (/\.py$/.test(lower)) return 'python'
  return ''
}

function hashText(str) {
  // 轻量 FNV-1a 32 位哈希，仅用于本地去重
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

function isStarterTemplate(lang, trimmedCode) {
  const builtin = BUILTIN_TEMPLATES[lang]?.trim()
  if (builtin && trimmedCode === builtin) return true
  try {
    const custom = templateForLanguage(lang)?.trim()
    if (custom && trimmedCode === custom) return true
  } catch {
    /* 忽略 */
  }
  return false
}

function mergeBuckets(target, incoming) {
  for (const [key, symMap] of Object.entries(incoming)) {
    let dst = target[key]
    if (!dst) {
      dst = Object.create(null)
      target[key] = dst
    }
    for (const [sym, count] of Object.entries(symMap)) {
      if (!TRACKABLE_SYMBOLS.has(sym) || !(count > 0)) continue
      dst[sym] = (dst[sym] || 0) + count
    }
  }
}

function pruneMap(table, maxKeys, maxSymsPerKey) {
  const entries = []
  for (const [key, symMap] of Object.entries(table)) {
    const syms = Object.entries(symMap)
      .filter(([s, c]) => TRACKABLE_SYMBOLS.has(s) && c >= 1)
      .sort((a, b) => b[1] - a[1])
      .slice(0, maxSymsPerKey)
    if (!syms.length) continue
    let total = 0
    for (const [, c] of syms) total += c
    entries.push({ key, total, syms })
  }
  if (maxKeys > 0 && entries.length > maxKeys) {
    entries.sort((a, b) => b.total - a.total)
    entries.length = maxKeys
  }
  const out = {}
  for (const { key, syms } of entries) {
    const bucket = {}
    for (const [s, c] of syms) bucket[s] = Math.round(c * 10) / 10
    out[key] = bucket
  }
  return out
}

function decayMap(table, factor) {
  for (const symMap of Object.values(table)) {
    for (const sym of Object.keys(symMap)) {
      const next = symMap[sym] * factor
      if (next < 1) delete symMap[sym]
      else symMap[sym] = next
    }
  }
}

function pruneLangBucket(bucket) {
  if (bucket.tokens > MAX_TOKENS_BEFORE_DECAY) {
    decayMap(bucket.ctx, DECAY_FACTOR)
    decayMap(bucket.word, DECAY_FACTOR)
    decayMap(bucket.member, DECAY_FACTOR)
    bucket.tokens = Math.round(bucket.tokens * DECAY_FACTOR)
  }
  bucket.ctx = pruneMap(bucket.ctx, 0, MAX_SYMS_PER_BUCKET)
  bucket.word = pruneMap(bucket.word, MAX_WORDS_PER_LANG, MAX_SYMS_PER_BUCKET)
  bucket.member = pruneMap(bucket.member, MAX_MEMBERS_PER_LANG, MAX_SYMS_PER_BUCKET)
}

function readStorageJson(key) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null
    const raw = window.localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeStorageJson(key, value) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* 配额满或隐私模式静默忽略 */
  }
}

function sanitizeLangBucket(raw) {
  if (!raw || typeof raw !== 'object') return createEmptyLangBucket()
  return {
    files: Number.isFinite(raw.files) && raw.files >= 0 ? Math.floor(raw.files) : 0,
    tokens: Number.isFinite(raw.tokens) && raw.tokens >= 0 ? Math.floor(raw.tokens) : 0,
    ctx: raw.ctx && typeof raw.ctx === 'object' ? pruneMap(raw.ctx, 0, MAX_SYMS_PER_BUCKET) : {},
    word:
      raw.word && typeof raw.word === 'object'
        ? pruneMap(raw.word, MAX_WORDS_PER_LANG, MAX_SYMS_PER_BUCKET)
        : {},
    member:
      raw.member && typeof raw.member === 'object'
        ? pruneMap(raw.member, MAX_MEMBERS_PER_LANG, MAX_SYMS_PER_BUCKET)
        : {},
  }
}

function loadProfile() {
  const parsed = readStorageJson(SMART_KEYS_PROFILE_KEY)
  if (!parsed || typeof parsed !== 'object' || parsed.v !== PROFILE_VERSION) {
    return createEmptyProfile()
  }
  return {
    v: PROFILE_VERSION,
    cpp: sanitizeLangBucket(parsed.cpp),
    python: sanitizeLangBucket(parsed.python),
  }
}

function loadLearnedHashes() {
  const parsed = readStorageJson(LEARNED_HASHES_KEY)
  if (!Array.isArray(parsed)) return []
  return parsed.filter((x) => typeof x === 'string').slice(-MAX_LEARNED_HASHES)
}

let profile = loadProfile()
let learnedHashes = loadLearnedHashes()
let learnedHashSet = new Set(learnedHashes)

function computeStats() {
  return {
    cppFiles: profile.cpp.files,
    pythonFiles: profile.python.files,
    totalFiles: profile.cpp.files + profile.python.files,
    totalTokens: profile.cpp.tokens + profile.python.tokens,
  }
}

export const smartKeysProfileStats = ref(computeStats())

function persistProfile() {
  writeStorageJson(SMART_KEYS_PROFILE_KEY, profile)
  writeStorageJson(LEARNED_HASHES_KEY, learnedHashes)
  smartKeysProfileStats.value = computeStats()
}

function recordHash(sig) {
  if (learnedHashSet.has(sig)) return false
  learnedHashes.push(sig)
  learnedHashSet.add(sig)
  while (learnedHashes.length > MAX_LEARNED_HASHES) {
    const oldest = learnedHashes.shift()
    if (oldest) learnedHashSet.delete(oldest)
  }
  return true
}

/** 读取当前内存中的个性化统计档案（供 smartKeys.js 实时打分，零 I/O） */
export function getSmartKeysProfile() {
  return profile
}

/**
 * 从单份代码增量学习符号转移习惯（自动跳过默认模板、过短草稿与已学过的相同内容）。
 * @returns {{ learned: boolean, tokens: number }}
 */
export function learnFromCode(language, code, { skipTemplateCheck = true, dedup = true } = {}) {
  const lang = normalizeLang(language)
  if (!lang || typeof code !== 'string') return { learned: false, tokens: 0 }
  if (code.length > MAX_FILE_BYTES) return { learned: false, tokens: 0 }
  const trimmed = code.trim()
  const nonSpaceLen = trimmed.replace(/\s+/g, '').length
  if (nonSpaceLen < MIN_CODE_NONSPACE_CHARS) return { learned: false, tokens: 0 }
  if (skipTemplateCheck && isStarterTemplate(lang, trimmed)) return { learned: false, tokens: 0 }

  const sig = `${lang}:${hashText(trimmed)}`
  if (dedup && learnedHashSet.has(sig)) return { learned: false, tokens: 0 }

  const stats = extractCorpusStats(lang, code)
  if (stats.tokens === 0) return { learned: false, tokens: 0 }

  const bucket = profile[lang]
  mergeBuckets(bucket.ctx, stats.ctx)
  mergeBuckets(bucket.word, stats.word)
  mergeBuckets(bucket.member, stats.member)
  bucket.files += 1
  bucket.tokens += stats.tokens
  pruneLangBucket(bucket)
  if (dedup) recordHash(sig)
  persistProfile()
  return { learned: true, tokens: stats.tokens }
}

/**
 * 批量导入外部历史代码（支持 File / `{ name, text }`），只沉淀统计权重、不保存源码。
 * @param {Array<File | { name: string, text: string }>} items
 */
export async function importCorpusFiles(items) {
  let learnedFiles = 0
  let skippedFiles = 0
  let addedTokens = 0
  const list = Array.from(items || [])

  for (const item of list) {
    const name = item?.name || ''
    const lang = languageFromFilename(name)
    if (!lang) {
      skippedFiles += 1
      continue
    }
    let text = ''
    try {
      text = typeof item.text === 'function' ? await item.text() : String(item.text || '')
    } catch {
      skippedFiles += 1
      continue
    }
    const res = learnFromCode(lang, text, { skipTemplateCheck: false, dedup: true })
    if (res.learned) {
      learnedFiles += 1
      addedTokens += res.tokens
    } else {
      skippedFiles += 1
    }
  }

  return {
    learnedFiles,
    skippedFiles,
    addedTokens,
    ...computeStats(),
  }
}

function collectVfsFiles(nodes, out = []) {
  for (const node of nodes || []) {
    if (!node) continue
    if (node.type === 'directory') {
      collectVfsFiles(node.children, out)
    } else if (node.type === 'file' && languageFromFilename(node.path || node.name)) {
      out.push(node.path)
    }
  }
  return out
}

let vfsGetter = null

export function setSmartKeysVfsGetter(fn) {
  vfsGetter = typeof fn === 'function' ? fn : null
}

function resolveVfs(customGetter) {
  const getter = typeof customGetter === 'function' ? customGetter : vfsGetter
  if (!getter) return null
  try {
    return getter()
  } catch {
    return null
  }
}

/**
 * 扫描当前工作区已有代码文件并增量学习（自动跳过未改动模板与已学过的哈希）。
 */
export async function learnFromWorkspace(customGetter) {
  const vfs = resolveVfs(customGetter)
  if (!vfs) return { learnedFiles: 0, addedTokens: 0 }

  let tree
  try {
    tree = await vfs.getTree()
  } catch {
    return { learnedFiles: 0, addedTokens: 0 }
  }

  const paths = collectVfsFiles(tree).slice(0, MAX_WORKSPACE_FILES)
  let learnedFiles = 0
  let addedTokens = 0

  for (const path of paths) {
    const lang = languageFromFilename(path)
    if (!lang) continue
    try {
      const content = await vfs.readFile(path)
      const res = learnFromCode(lang, content, { skipTemplateCheck: true, dedup: true })
      if (res.learned) {
        learnedFiles += 1
        addedTokens += res.tokens
      }
    } catch {
      /* 单文件读取失败不影响其余文件 */
    }
  }

  return { learnedFiles, addedTokens }
}

/** 重置全部个人符号统计，退回纯通用先验 */
export function resetSmartKeysProfile() {
  profile = createEmptyProfile()
  learnedHashes = []
  learnedHashSet = new Set()
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(SMART_KEYS_PROFILE_KEY)
      window.localStorage.removeItem(LEARNED_HASHES_KEY)
    }
  } catch {
    /* 忽略 */
  }
  smartKeysProfileStats.value = computeStats()
}

let learningInitialized = false
let stopVfsSub = null
let pendingIdleTimer = 0
const pendingPaths = new Set()
let flushTimer = 0

async function flushPendingPaths() {
  flushTimer = 0
  const batch = [...pendingPaths]
  pendingPaths.clear()
  const vfs = resolveVfs()
  if (!vfs) return
  for (const path of batch) {
    const lang = languageFromFilename(path)
    if (!lang) continue
    try {
      const content = await vfs.readFile(path)
      learnFromCode(lang, content, { skipTemplateCheck: true, dedup: true })
    } catch {
      /* 忽略 */
    }
  }
}

/**
 * 启动工作区自动增量学习（幂等）：
 * 1) 启动空闲期扫一次工作区已有代码；
 * 2) 监听 VFS 写入事件，文件落盘后防抖增量更新个人统计表。
 */
export function initSmartKeysLearning(customGetter) {
  if (typeof customGetter === 'function') vfsGetter = customGetter
  if (learningInitialized || typeof window === 'undefined') return
  learningInitialized = true

  const scheduleIdleScan = () => {
    pendingIdleTimer = 0
    void learnFromWorkspace()
  }
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(scheduleIdleScan, { timeout: 3500 })
  } else {
    pendingIdleTimer = window.setTimeout(scheduleIdleScan, 2500)
  }

  const vfs = resolveVfs()
  if (!vfs) return
  stopVfsSub = vfs.onDidChange((event) => {
    if (!event || (event.type !== 'write' && event.type !== 'create')) return
    const path = event.path || event.node?.path
    if (!path || !languageFromFilename(path)) return
    pendingPaths.add(path)
    if (flushTimer) window.clearTimeout(flushTimer)
    flushTimer = window.setTimeout(() => {
      void flushPendingPaths()
    }, 1500)
  })
}

export function disposeSmartKeysLearning() {
  learningInitialized = false
  if (stopVfsSub) {
    stopVfsSub()
    stopVfsSub = null
  }
  if (pendingIdleTimer) {
    window.clearTimeout(pendingIdleTimer)
    pendingIdleTimer = 0
  }
  if (flushTimer) {
    window.clearTimeout(flushTimer)
    flushTimer = 0
  }
  pendingPaths.clear()
}
