import { beforeEach, describe, expect, it } from 'vitest'
import { predictSmartKeys } from '../smartKeys.js'
import {
  extractCorpusStats,
  getSmartKeysProfile,
  importCorpusFiles,
  learnFromCode,
  resetSmartKeysProfile,
} from '../smartKeysProfile.js'
import { BUILTIN_TEMPLATES } from '../templates.js'

const labels = (ctx) => predictSmartKeys(ctx).map((item) => item.label)

describe('predictSmartKeys — C++ single-line & multi-line context', () => {
  it('always returns exact count (3) unique keys', () => {
    for (const ctx of [
      { language: 'cpp', beforeText: '' },
      { language: 'python', beforeText: '' },
      { language: 'markdown', beforeText: '' },
    ]) {
      const res = predictSmartKeys(ctx)
      expect(res).toHaveLength(3)
      expect(new Set(res.map((r) => r.label)).size).toBe(3)
    }
  })

  it('predicts >> / << for single-line and multi-line cin / cout chains', () => {
    expect(labels({ beforeText: 'cin >> a\n    >> b' })[0]).toBe('>>')
    expect(labels({ beforeText: 'cout << a\n     << b' })[0]).toBe('<<')
    expect(labels({ beforeText: 'std::cout << x' })).toContain(';')
  })

  it('predicts template angle brackets and jump-out for vector / pair', () => {
    expect(labels({ beforeText: 'vector' })[0]).toBe('<')
    expect(labels({ beforeText: 'vector<int' })[0]).toBe('>')
    expect(labels({ beforeText: 'pair<int, int', afterLine: '>' })[0]).toBe('→>')
  })

  it('predicts for-loop parts across single-line and multi-line headers', () => {
    expect(labels({ beforeText: 'for' })[0]).toBe('(')
    expect(labels({ beforeText: 'for (int i = 0' })[0]).toBe(';')
    expect(labels({ beforeText: 'for (int i = 0;\n     i' })[0]).toBe('<')
    expect(labels({ beforeText: 'for (int i = 0;\n     i < n' })[0]).toBe(';')
    expect(labels({ beforeText: 'for (int i = 0;\n     i < n;\n     i' })[0]).toBe('++')
  })

  it('predicts { after if / for / function header and ; after struct/array }', () => {
    expect(labels({ beforeText: 'if (a > 0 &&\n    b < n)' })[0]).toBe('{')
    expect(labels({ beforeText: 'int solve(int n)' })[0]).toBe('{')
    expect(labels({ beforeText: 'struct Node {\n  int u, v;\n}' })[0]).toBe(';')
    expect(labels({ beforeText: 'int a[] = {\n  1, 2\n}' })[0]).toBe(';')
    // Normal if block closing brace should not force `;` first
    expect(labels({ beforeText: 'if (ok) {\n  doWork();\n}' })[0]).not.toBe(';')
  })

  it('handles multi-line block comments and string literals without leaking code tokens', () => {
    expect(labels({ beforeText: '/* multi-line\n   comment body' })[0]).toBe('*/')
    expect(labels({ beforeText: '/* done', afterLine: '*/' })[0]).toBe('→*/')
    expect(labels({ beforeText: 'cout << "hello', afterLine: '"' }).slice(0, 2)).toEqual([
      '→"',
      '\\n',
    ])
  })

  it('offers one-step jump-out and jump-out-with-semicolon before closing )', () => {
    const callKeys = predictSmartKeys({ beforeText: 'v.push_back(x', afterLine: ')' })
    expect(callKeys[0]).toMatchObject({ label: '→)', payload: { type: 'jumpOut', chars: 1 } })
    expect(callKeys[1]).toMatchObject({
      label: ');',
      payload: { type: 'jumpOut', chars: 1, append: ';' },
    })

    // Inside if (...|), do NOT offer `);`
    const ifLabels = labels({ beforeText: 'if (a < b', afterLine: ')' })
    expect(ifLabels[0]).toBe('→)')
    expect(ifLabels).not.toContain(');')
  })

  it('recognizes #include, namespaces, and pointer hints', () => {
    expect(labels({ beforeText: '#include ' })[0]).toBe('<')
    expect(labels({ beforeText: 'std' })[0]).toBe('::')
    expect(labels({ beforeText: 'it' })[0]).toBe('->')
  })
})

describe('predictSmartKeys — Python & Markdown', () => {
  it('predicts Python colons, multi-line lists, and jump-out ):', () => {
    expect(labels({ language: 'python', beforeText: 'def solve' })[0]).toBe('(')
    expect(labels({ language: 'python', beforeText: 'if x > 0' })[0]).toBe(':')
    expect(labels({ language: 'python', beforeText: 'arr = [\n  1,\n  2' })).toContain(']')
    const defKeys = predictSmartKeys({ language: 'python', beforeText: 'def f(x', afterLine: ')' })
    expect(defKeys[0].label).toBe('→)')
    expect(defKeys[1]).toMatchObject({
      label: '):',
      payload: { type: 'jumpOut', chars: 1, append: ':' },
    })
  })

  it('predicts Markdown line-start and inline/block math', () => {
    expect(labels({ language: 'markdown', beforeText: '' })[0]).toBe('#')
    expect(labels({ language: 'markdown', beforeText: 'Sum is $a_i', afterLine: '$' }).slice(0, 2)).toEqual([
      '→$',
      '\\',
    ])
    expect(labels({ language: 'markdown', beforeText: '$$\nx', afterLine: '$$' })[0]).toBe('→$$')
  })
})

describe('predictSmartKeys — 3-layer fusion (priors + live file symbols + personal corpus)', () => {
  beforeEach(() => {
    resetSmartKeysProfile()
  })

  it('predicts ( for sort, common STL functions, member methods, and [ for auto lambda init', () => {
    expect(labels({ beforeText: 'int main() {\n  sort' })[0]).toBe('(')
    expect(labels({ beforeText: 'sort(a.begin' })[0]).toBe('(')
    expect(labels({ beforeText: 'v.push_back' })[0]).toBe('(')
    expect(labels({ beforeText: 'int x = max' })[0]).toBe('(')
    expect(labels({ beforeText: 'auto dfs = ' })[0]).toBe('[')
    // Struct/pair data fields should not push `(` first
    expect(labels({ beforeText: 'int x = p.first' })[0]).not.toBe('(')
    // Python built-in functions and list methods
    expect(labels({ language: 'python', beforeText: 'print' })[0]).toBe('(')
    expect(labels({ language: 'python', beforeText: 'arr.append' })[0]).toBe('(')
  })

  it('extracts live symbols from current file (functions, lambdas, macros, templates)', () => {
    const cppFile = [
      '#define rep(i, a, b) for (int i = (a); i < (b); ++i)',
      'template<typename T> struct SegTree { int n; };',
      'void custom_relax(int u, int v) { }',
      'int main() {',
      '  auto go_down = [&](int u) { return u; };',
      '  int x = 1;',
      '}',
    ].join('\n')

    expect(labels({ beforeText: '  custom_relax', fullText: cppFile })[0]).toBe('(')
    expect(labels({ beforeText: '  int y = go_down', fullText: cppFile })[0]).toBe('(')
    expect(labels({ beforeText: '  rep', fullText: cppFile })[0]).toBe('(')
    expect(labels({ beforeText: '  SegTree', fullText: cppFile })[0]).toBe('<')

    const pyFile = 'def calc_ans(n):\n    return n\n\nx = calc_ans'
    expect(labels({ language: 'python', beforeText: 'x = calc_ans', fullText: pyFile })[0]).toBe(
      '(',
    )
  })

  it('learns personalized user habits from corpus and adapts recommendations per user', async () => {
    const userACode = `
#define pb push_back
#define V vector
void solve() {
  V<int> a;
  V<long long> b;
  V<int> c;
  for (int i = 0; i < 10; ++i) {
    a.pb(i);
    b.pb(i);
    c.pb(i);
    chkmax(ans, i);
    chkmax(best, i);
    chkmax(res, i);
  }
}
`
    const stats = extractCorpusStats('cpp', userACode)
    expect(stats.member.pb['(']).toBe(3)
    expect(stats.word.V['<']).toBe(3)
    expect(stats.word.chkmax['(']).toBe(3)

    const imported = await importCorpusFiles([
      { name: 'a.cpp', text: userACode },
      { name: 'a_dup.cpp', text: userACode },
      { name: 'notes.txt', text: 'ignored file' },
    ])
    expect(imported.learnedFiles).toBe(1)
    expect(imported.skippedFiles).toBe(2)

    expect(labels({ beforeText: '  a.pb' })[0]).toBe('(')
    expect(labels({ beforeText: '  V' })[0]).toBe('<')
    expect(labels({ beforeText: '  int r = chkmax' })[0]).toBe('(')

    // A different user whose corpus uses `.fi` as a pair field (followed by `,` and `==`)
    const userBProfile = {
      v: 1,
      cpp: {
        files: 5,
        tokens: 300,
        ctx: {},
        word: {},
        member: { fi: { ',': 18, '==': 12 } },
      },
      python: { files: 0, tokens: 0, ctx: {}, word: {}, member: {} },
    }
    expect(labels({ beforeText: '  int x = p.fi', profile: userBProfile })[0]).toBe(',')

    // Starter template is skipped by automatic workspace learning
    resetSmartKeysProfile()
    const skipRes = learnFromCode('cpp', BUILTIN_TEMPLATES.cpp)
    expect(skipRes.learned).toBe(false)
    expect(getSmartKeysProfile().cpp.files).toBe(0)
  })

  it('recommends Tab for suggest popup, snippet mode, multi-line selection, and under-indented lines', () => {
    // 1) Autocomplete popup on partial prefix -> Tab in slot 1
    const suggestPartial = predictSmartKeys({ beforeText: 'v.push_b', suggestVisible: true })
    expect(suggestPartial[0]).toMatchObject({ label: 'Tab', payload: { type: 'tab' } })
    expect(suggestPartial).toHaveLength(3)

    // 1b) Autocomplete popup on already-complete keyword/func -> keep `(` in slot 1, put Tab in slot 2
    const suggestExact = predictSmartKeys({ beforeText: 'if', suggestVisible: true })
    expect(suggestExact[0].label).toBe('(')
    expect(suggestExact[1]).toMatchObject({ label: 'Tab', payload: { type: 'tab' } })

    // 2) Snippet placeholder mode -> Tab in slot 1
    const snippetKeys = predictSmartKeys({ beforeText: 'for (int i = 0', inSnippetMode: true })
    expect(snippetKeys[0]).toMatchObject({ label: 'Tab', payload: { type: 'tab' } })

    // 3) Multi-line selection -> Tab + outdent (⇤)
    const multiKeys = predictSmartKeys({
      beforeText: 'int a = 1;\nint b = 2;',
      hasMultiLineSelection: true,
    })
    expect(multiKeys[0]).toMatchObject({ label: 'Tab', payload: { type: 'tab' } })
    expect(multiKeys[1]).toMatchObject({
      label: '⇤',
      payload: { type: 'command', id: 'outdent' },
    })

    // 4) Leading-whitespace indentation zones
    expect(labels({ beforeText: 'int main() {\n' })[0]).toBe('Tab')
    expect(labels({ beforeText: 'int main() {\n    int a;\n' })[0]).toBe('Tab')
    // Already aligned line inside block should not push Tab ahead of code symbols
    expect(labels({ beforeText: 'int main() {\n    int a;\n    ' })[0]).not.toBe('Tab')
    expect(labels({ language: 'python', beforeText: 'def solve():\n' })[0]).toBe('Tab')
    expect(labels({ language: 'markdown', beforeText: '- ' })[0]).toBe('Tab')
  })
})
