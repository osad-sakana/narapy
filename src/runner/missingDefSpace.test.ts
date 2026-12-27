import { describe, expect, it } from 'vitest'
import { describeMissingDefSpace, findMissingDefSpace } from './missingDefSpace'
import { translateErrorMessage, translatePythonError } from './errorTranslator'

const find = (line: string, msg = 'invalid syntax') => findMissingDefSpace(msg, line)

describe('findMissingDefSpace', () => {
  it.each([
    ['def__init__(self):', '__init__'],
    ['    def__init__(self):', '__init__'],
    ['defmain():', 'main'],
    ['defmain(): pass', 'main'],
    ['defadd(a: int, b: int) -> int:', 'add'],
    ['defadd(a, b=(1, 2)):', 'add'],
    ['defadd(a, b=")"):  # コメント', 'add'],
    ['def__init__(self) :', '__init__'],
    ['    def__str__(self): return "a"', '__str__'],
    ['async defmain():', 'main'],
    ['def挨拶():', '挨拶'],
  ])('%s', (line, name) => {
    expect(find(line)?.name).toBe(name)
  })

  it('1 行の本体が式のときのメッセージも扱う', () => {
    expect(find('defmain(): print(1)', 'illegal target for annotation')?.name).toBe('main')
  })

  it('波線の範囲は def と名前の部分（行頭からの文字位置）', () => {
    expect(find('    def__init__(self):')).toMatchObject({ start: 4, end: 15 })
  })

  it.each([
    'default(x)',
    'default(x):',
    'defaultdict(list):',
    'def f():',
    'def __init__(self):',
    'defmain()',
    'x = defmain():',
    'if defined(x):',
    'def2():',
    '# defmain():',
    '"defmain():"',
    'defmain(x) + f(y):',
    'defmain(:',
  ])('出さない: %s', line => {
    expect(find(line)).toBeNull()
  })

  it('より具体的な構文エラーは上書きしない', () => {
    expect(find('defmain():', 'invalid syntax. Perhaps you forgot a comma?')).toBeNull()
  })
})

describe('describeMissingDefSpace', () => {
  it('何が・原因・直し方の 3 段', () => {
    const d = describeMissingDefSpace('main')
    expect(d.description).toBe('「def」と「main」の間に、半角スペースがありません。')
    expect(d.reason).toContain('半角スペース')
    expect(d.hint).toContain('def main(...):')
  })

  it('__名前__ には特別な名前の説明を足す', () => {
    expect(describeMissingDefSpace('__init__').reason).toContain('「__init__」のように「__」（アンダースコア 2 つ）で前後を囲んだ名前は、Python が用意した特別な名前です。')
  })

  it.each(['main', '__private', 'name__', '____'])('%s には足さない', name => {
    expect(describeMissingDefSpace(name).reason).not.toContain('特別な名前')
  })
})

describe('翻訳への組み込み', () => {
  const traceback = (line: string, msg = 'invalid syntax'): string =>
    `Traceback (most recent call last):\n  File "<exec>", line 2\n    ${line}\n                     ^\nSyntaxError: ${msg}`

  it('実行時のトレースバック', () => {
    expect(translatePythonError(traceback('def__init__(self):'))).toMatchObject({
      line: 2,
      errorType: 'SyntaxError',
      description: '「def」と「__init__」の間に、半角スペースがありません。',
      matched: true,
    })
    expect(translatePythonError(traceback('defmain(): print(1)', 'illegal target for annotation'))?.matched).toBe(true)
  })

  it('入力中の診断（ソース行を渡す）', () => {
    expect(translateErrorMessage('SyntaxError', 'invalid syntax', 'defmain():')?.description).toContain('半角スペース')
    expect(translateErrorMessage('SyntaxError', 'invalid syntax', 'x = = 1')?.description).toBe('文法エラーがあります。')
  })
})
