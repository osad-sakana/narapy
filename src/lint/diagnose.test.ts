import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadPyodide, type PyodideInterface } from 'pyodide'

// 本番と同じ Pyodide(CPython 3.12) で Python 側の検出ロジックを検証する。
let py: PyodideInterface

beforeAll(async () => {
  py = await loadPyodide()
  py.runPython(readFileSync(new URL('./diagnose.py', import.meta.url), 'utf-8'))
}, 60_000)

interface Diag {
  kind: string
  severity: string
  line: number
  col: number
  endLine: number
  endCol: number
  errorType?: string
  msg?: string
  name?: string
  suggestion?: string | null
}
interface Result { status: string; diagnostics?: Diag[] }

function diagnose(source: string): Result {
  const fn = py.globals.get('_narapy_diagnose')
  try {
    return JSON.parse(fn(source) as string) as Result
  } finally {
    fn.destroy()
  }
}

function first(source: string): Diag {
  const r = diagnose(source)
  expect(r.status).toBe('ok')
  expect(r.diagnostics?.length).toBeGreaterThan(0)
  return r.diagnostics![0]
}

describe('構文エラー', () => {
  it('コロンの付け忘れ', () => {
    const d = first('for i in range(3)\n    pass')
    expect(d).toMatchObject({ kind: 'syntax', severity: 'error', errorType: 'SyntaxError', line: 1, col: 18 })
    expect(d.msg).toContain("expected ':'")
  })

  it('if の中の = は比較の取り違え', () => {
    const d = first('x = 1\nif x = 1:\n    pass')
    expect(d.msg).toContain("Maybe you meant '=='")
    expect(d.line).toBe(2)
  })

  it('閉じ忘れの括弧は開き括弧の位置を指す', () => {
    const d = first("print('a'\nx = 1")
    expect(d.msg).toContain('was never closed')
    expect(d).toMatchObject({ line: 1, col: 6, endCol: 7 })
  })

  it('文字列の閉じ忘れ', () => {
    expect(first("print('abc)").msg).toContain('unterminated string literal')
  })

  it('インデント不足', () => {
    const d = first('def f():\nprint(1)')
    expect(d).toMatchObject({ errorType: 'IndentationError', line: 2 })
  })

  it('余分なインデントは行頭の空白を指す', () => {
    const d = first('def f():\n    x = 1\n      y = 2')
    expect(d).toMatchObject({ errorType: 'IndentationError', line: 3, col: 1, endCol: 7 })
  })

  it('インデントの不揃い', () => {
    expect(first('if x:\n    a\n  b').msg).toContain('unindent does not match')
  })

  it('タブとスペースの混在', () => {
    expect(first('def f():\n  if x:\n\tpass').errorType).toBe('TabError')
  })

  it('compile 段階で分かるエラー（関数の外の return）', () => {
    const d = first('return 1')
    expect(d.msg).toContain("'return' outside function")
  })

  it('構文エラーがあるときは名前の検査をしない', () => {
    const r = diagnose('pritn("a"\n')
    expect(r.diagnostics?.map(d => d.kind)).toEqual(['syntax'])
  })

  it('日本語・絵文字の行でも UTF-16 の列を返す', () => {
    const d = first('x = "😀日本"; y = (1,\n')
    expect(d.kind).toBe('syntax')
    // 😀 は UTF-16 で 2 文字なので、'(' は 16 文字目ではなく 17 文字目
    expect(d.col).toBe(17)
  })

  it('範囲は行内に収まる', () => {
    const r = diagnose('x = (1,\n')
    const d = r.diagnostics![0]
    expect(d.endLine).toBe(d.line)
    expect(d.endCol).toBeGreaterThan(d.col)
  })
})

describe('未定義の名前', () => {
  it('綴りミスは候補つきで出す', () => {
    const r = diagnose('pritn("a")')
    expect(r.diagnostics).toEqual([
      { kind: 'undefined_name', severity: 'error', line: 1, col: 1, endLine: 1, endCol: 6, name: 'pritn', suggestion: 'print' },
    ])
  })

  it('似た名前がなければ候補なし', () => {
    expect(diagnose('zzzqqq').diagnostics?.[0]).toMatchObject({ name: 'zzzqqq', suggestion: null })
  })

  it('自分で定義した名前の綴りミスにも候補を出す', () => {
    const r = diagnose('count = 1\nprint(cuont)')
    expect(r.diagnostics?.[0]).toMatchObject({ name: 'cuont', suggestion: 'count', line: 2, col: 7 })
  })

  it('関数の中の未定義の名前', () => {
    expect(diagnose('def f():\n    return foo').diagnostics?.[0]).toMatchObject({ name: 'foo', line: 2 })
  })

  it.each([
    ['組み込み', 'print(len([1]))'],
    ['代入', 'x = 1\nprint(x)'],
    ['関数の引数', 'def f(a):\n    return a'],
    ['内包表記の変数', 'print([i for i in range(3)])'],
    ['for の変数', 'for i in range(3):\n    print(i)'],
    ['import', 'import math\nprint(math.pi)'],
    ['from import', 'from math import pi\nprint(pi)'],
    ['import as', 'import numpy as np\nnp'],
    ['関数定義', 'def f():\n    pass\nf()'],
    ['クラス定義', 'class A:\n    pass\nA()'],
    ['後ろで定義した関数を中から呼ぶ', 'def f():\n    return g()\ndef g():\n    return 1'],
    ['except as', 'try:\n    pass\nexcept ValueError as e:\n    print(e)'],
    ['with as', 'with open("a") as f:\n    f'],
    ['global 宣言', 'def f():\n    global z\n    z = 1\nprint(z)'],
    ['__name__', 'print(__name__)'],
    ['walrus', 'if (n := 3) > 2:\n    print(n)'],
    ['lambda の引数', 'f = lambda a: a + 1'],
    ['match のキャプチャ', 'match 1:\n    case x:\n        print(x)'],
  ])('出さない: %s', (_label, source) => {
    expect(diagnose(source).diagnostics).toEqual([])
  })

  it('from x import * があるときは出さない', () => {
    expect(diagnose('from math import *\nprint(sin(1), foo)').diagnostics).toEqual([])
  })
})

describe('比較しただけの式', () => {
  it('単独の == は警告', () => {
    const r = diagnose('a = 1\na == 2')
    expect(r.diagnostics).toEqual([
      { kind: 'unused_comparison', severity: 'warning', line: 2, col: 1, endLine: 2, endCol: 7 },
    ])
  })

  it.each([
    ['代入', 'a = 1\nb = a == 2'],
    ['if の条件', 'a = 1\nif a == 2:\n    pass'],
    ['assert', 'a = 1\nassert a == 2'],
  ])('出さない: %s', (_label, source) => {
    expect(diagnose(source).diagnostics).toEqual([])
  })
})

describe('落ちない', () => {
  it('空文字は問題なし', () => {
    expect(diagnose('')).toEqual({ status: 'ok', diagnostics: [] })
  })

  it('空白だけ・コメントだけ', () => {
    expect(diagnose('   \n\n# c\n').diagnostics).toEqual([])
  })

  it('CRLF でも行番号が合う', () => {
    expect(diagnose('a = 1\r\nprint(zzzqqq)\r\n').diagnostics?.[0]).toMatchObject({ line: 2 })
  })

  it.each([
    ['書きかけの def', 'def'],
    ['書きかけの def (', 'def f('],
    ['書きかけの class', 'class A('],
    ['書きかけの文字列', 'x = "abc'],
    ['書きかけの三重引用符', 'x = """abc'],
    ['行末のバックスラッシュ', 'x = 1 + \\'],
    ['ヌル文字', 'x = 1\u0000'],
    ['全角スペース', 'x = 1\u3000+ 2'],
    ['深いネスト', '('.repeat(500)],
    ['深い式', Array<string>(3000).fill('1').join('+')],
  ])('例外にしない: %s', (_label, source) => {
    const r = diagnose(source)
    expect(['ok', 'failed']).toContain(r.status)
  })
})
