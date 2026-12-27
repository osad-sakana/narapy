import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadPyodide, type PyodideInterface } from 'pyodide'

// 本番と同じ Pyodide(CPython 3.12) で、名前の解決を検証する
let py: PyodideInterface

beforeAll(async () => {
  py = await loadPyodide()
  py.runPython(readFileSync(new URL('./nameMarks.py', import.meta.url), 'utf-8'))
}, 60_000)

interface RawMark { line: number; col: number; endCol: number; kind: string }
interface Result { status: string; marks?: RawMark[] }

function resolve(source: string): Result {
  const fn = py.globals.get('_narapy_name_marks')
  try {
    return JSON.parse(fn(source) as string) as Result
  } finally {
    fn.destroy()
  }
}

/** 「行:文字=種類」の形にする（m = 書き換えられる値、f = 関数） */
function marks(source: string): string[] {
  const lines = source.split('\n')
  // 引数の下地はほかの印と重なるので、下の専用の describe で確かめる
  return (resolve(source).marks ?? []).filter((mark) => mark.kind !== 'param').map(
    (mark) => `${mark.line}:${lines[mark.line - 1].slice(mark.col - 1, mark.endCol - 1)}=${mark.kind === 'mutable' ? 'm' : mark.kind === 'module' ? 'M' : 'f'}`,
  )
}

describe('書き換えられる値（点線）', () => {
  it('2 回以上代入した変数。宣言も使用もすべて', () => {
    expect(marks('x = 1\nx = 2\nshow(x)')).toEqual(['1:x=m', '2:x=m', '3:x=m'])
  })
  it('1 回だけ代入した変数には付けない', () => {
    expect(marks('x = 1\nshow(x)')).toEqual([])
  })
  it('+= は再代入', () => {
    expect(marks('n = 0\nn += 1')).toEqual(['1:n=m', '2:n=m'])
  })
  it('海象演算子', () => {
    expect(marks('if (n := 1) and (n := 2):\n    pass')).toEqual(['1:n=m', '1:n=m'])
  })
  it('for の変数は 1 回の束縛。別の代入が加わると付く', () => {
    expect(marks('for i in xs:\n    show(i)')).toEqual([])
    expect(marks('i = 0\nfor i in xs:\n    pass')).toEqual(['1:i=m', '2:i=m'])
  })
  it('引数は、本体で再代入されたときだけ', () => {
    expect(marks('def f(a):\n    return a')).toEqual(['1:f=f'])
    expect(marks('def f(a):\n    a = a + 1\n    return a')).toEqual(['1:f=f', '1:a=m', '2:a=m', '2:a=m', '3:a=m'])
  })
  it('別の関数の同じ名前は別のもの', () => {
    const source = 'def f():\n    x = 1\n    x = 2\ndef g():\n    x = 1\n    return x'
    expect(marks(source)).toEqual(['1:f=f', '2:x=m', '3:x=m', '4:g=f'])
  })
  it('global で書き換える名前は、モジュール側の宣言と使用にも付く', () => {
    const source = 'count = 0\ndef inc():\n    global count\n    count += 1\nshow(count)'
    expect(marks(source)).toEqual(['1:count=m', '2:inc=f', '4:count=m', '5:count=m'])
  })
  it('nonlocal', () => {
    const source = 'def outer():\n    n = 0\n    def inner():\n        nonlocal n\n        n += 1\n    return n'
    expect(marks(source)).toEqual(['1:outer=f', '2:n=m', '3:inner=f', '5:n=m', '6:n=m'])
  })
  it('内包表記の変数は外側と別', () => {
    expect(marks('x = 1\nys = [x for x in xs]')).toEqual([])
  })
  it('クラスの中の名前は、メソッドからは見えない', () => {
    const source = 'class A:\n    v = 1\n    v = 2\n    def m(self):\n        v = 3\n        return v'
    expect(marks(source)).toEqual(['2:v=m', '3:v=m', '4:m=f'])
  })
  it('リストの中身の変更（append）は再代入ではない', () => {
    expect(marks('xs = []\nxs.append(1)')).toEqual([])
  })
})

describe('関数（実線）', () => {
  it('def の名前と、その呼び出し', () => {
    expect(marks('def f():\n    pass\nf()')).toEqual(['1:f=f', '3:f=f'])
  })
  it('async def・デコレータつきも関数', () => {
    expect(marks('async def f():\n    pass\n@d\ndef g():\n    pass')).toEqual(['1:f=f', '4:g=f'])
  })
  it('ほかで再束縛された名前には付けない', () => {
    expect(marks('def f():\n    pass\nf = 1')).toEqual([])
    expect(marks('def f():\n    pass\ndef f():\n    pass')).toEqual([])
  })
  it('クラス・import した名前には付けない', () => {
    expect(marks('import os\nclass A: pass\nx = [os, A]')).toEqual(['1:os=M', '3:os=M'])
  })
  it('組み込み関数は実線', () => {
    expect(marks('print(len(xs))')).toEqual(['1:print=f', '1:len=f'])
    expect(marks('for i in range(3):\n    n = int(input())')).toEqual(['1:range=f', '2:int=f', '2:input=f'])
  })
  it('自分で定義・代入した名前が組み込みと同じなら、組み込みとしては扱わない', () => {
    expect(marks('print = 1\nshow(2)')).toEqual([])
    expect(marks('def sum(a):\n    return a\nsum(1)')).toEqual(['1:sum=f', '3:sum=f'])
  })
  it('例外クラス・未定義の名前・import * があるときは付けない', () => {
    expect(marks('raise ValueError("x")')).toEqual([])
    expect(marks('foo(1)')).toEqual([])
    expect(marks('from m import *\nprint(1)')).toEqual(['1:m=M'])
    expect(marks('from m import x\nx = 1\nshow(x)')).toEqual(['1:m=M', '1:x=M'])
  })
  it('日本語の名前・文字列のあとでも列がずれない', () => {
    expect(marks('名前 = "あ"; x = 1\nx = 2')).toEqual(['1:x=m', '2:x=m'])
  })
})

describe('クラスのフィールドとメソッド', () => {
  const klass = [
    'class P:',
    '    def __init__(self):',
    '        self.x = 0',
    '        self.name = "a"',
    '    def move(self):',
    '        self.x += 1',
    '        self.hello()',
    '    def hello(self):',
    '        return self.name',
  ].join('\n')

  it('2 回以上代入したフィールドに点線、メソッドの呼び出しに実線', () => {
    expect(marks(klass)).toEqual([
      '2:__init__=f', '3:x=m', '5:move=f', '6:x=m', '7:hello=f', '8:hello=f',
    ])
  })
  it('インスタンスを 1 つの変数に入れたときは、その変数からも引く', () => {
    expect(marks(`${klass}\np = P()\np.move()\nshow(p.x)`)).toEqual([
      '2:__init__=f', '3:x=m', '5:move=f', '6:x=m', '7:hello=f', '8:hello=f', '11:move=f', '12:x=m',
    ])
  })
  it('型が分からないものには付けない', () => {
    expect(marks('def f(p):\n    p.move()\n    p.x = 1')).toEqual(['1:f=f'])
  })
  it('property は関数として扱わない', () => {
    const source = 'class A:\n    @property\n    def v(self):\n        return 1\n    def m(self):\n        return self.v'
    expect(marks(source)).toEqual(['5:m=f'])
  })
})

describe('構文エラー', () => {
  it('例外を出さず、エラーより前の読めた範囲で返す', () => {
    const result = resolve('x = 1\nx = 2\ndef f(:\n')
    expect(result.status).toBe('ok')
    expect(marks('x = 1\nx = 2\ndef f(:\n')).toEqual(['1:x=m', '2:x=m'])
  })
  it('途中で書きかけのブロックがあっても、前の範囲は返す', () => {
    expect(marks('x = 1\nx = 2\nif x:\n')).toEqual(['1:x=m', '2:x=m'])
  })
  it('空・コメントだけ', () => {
    expect(resolve('').marks).toEqual([])
    expect(resolve('# x').marks).toEqual([])
  })
  it('完全に読めないときは syntax_error', () => {
    expect(resolve('(((').status).toBe('syntax_error')
  })
})

describe('モジュール名（薄い下地）', () => {
  it('import 文と使用箇所。別名も', () => {
    expect(marks('import math\nmath.pi')).toEqual(['1:math=M', '2:math=M'])
    expect(marks('import numpy as np\nnp.pi')).toEqual(['1:numpy=M', '1:np=M', '2:np=M'])
    expect(marks('import os.path, sys')).toEqual(['1:os.path=M', '1:sys=M'])
  })
  it('from はモジュール名と、読み込んだ名前（別名と使用箇所も）', () => {
    expect(marks('from turtle import Turtle\nTurtle()')).toEqual(['1:turtle=M', '1:Turtle=M', '2:Turtle=M'])
    expect(marks('from .util import f as g, h\ng()')).toEqual(['1:util=M', '1:f=M', '1:g=M', '1:h=M', '2:g=M'])
    expect(marks('from m import (\n    a,\n    b,\n)')).toEqual(['1:m=M', '2:a=M', '3:b=M'])
  })
  it('別の値を代入し直した名前の使用には付けない', () => {
    expect(marks('import x\nx = 1\nshow(x)')).toEqual(['1:x=M'])
  })
})

describe('関数の引数（薄い下地）', () => {
  const params = (source: string): string[] => {
    const lines = source.split('\n')
    return (resolve(source).marks ?? []).filter((m) => m.kind === 'param')
      .map((m) => `${m.line}:${lines[m.line - 1].slice(m.col - 1, m.endCol - 1)}`)
  }

  it('定義と、本体で使う箇所。型注釈は含めない', () => {
    expect(params('def f(a: int, *b, c=1, **d):\n    return a, b, c, d'))
      .toEqual(['1:a', '1:b', '1:c', '1:d', '2:a', '2:b', '2:c', '2:d'])
  })
  it('self / cls と、関数の外の同じ名前には付けない', () => {
    expect(params('a = 1\ndef f(self, a):\n    pass\nshow(a)')).toEqual(['2:a'])
  })
  it('lambda と、内側の関数から使う引数', () => {
    expect(params('def f(n):\n    return lambda x: x + n')).toEqual(['1:n', '2:x', '2:x', '2:n'])
  })
})
