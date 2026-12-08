import { describe, expect, it } from 'vitest'
import { predictSmartKeys } from '../smartKeys.js'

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
