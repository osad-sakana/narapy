import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadPyodide, type PyodideInterface } from 'pyodide'
import { parseDiagnoseResult, type Diagnostic } from './diagnoseResult'
import { toProblemItems } from './diagnoseMarkers'

let py: PyodideInterface

beforeAll(async () => {
  py = await loadPyodide()
  for (const path of ['./misplacedDef.py', './diagnose.py']) py.runPython(readFileSync(new URL(path, import.meta.url), 'utf-8'))
}, 60_000)

function diagnose(source: string): readonly Diagnostic[] {
  const fn = py.globals.get('_narapy_diagnose')
  try {
    const result = parseDiagnoseResult(JSON.parse(fn(source) as string))
    expect(result?.status).toBe('ok')
    return result?.status === 'ok' ? result.diagnostics : []
  } finally {
    fn.destroy()
  }
}

const misplaced = (source: string): readonly Diagnostic[] => diagnose(source).filter(d => d.kind === 'misplaced_def')

const NESTED = `class Dog:
    def eat(self):
        print("もぐもぐ")

        def bark(self):
            print("ワン")

Dog().bark()
`

describe('字下げの間違いで def が別の場所にある', () => {
  it('メソッドが別のメソッドの中にある', () => {
    expect(misplaced(NESTED)).toEqual([
      expect.objectContaining({
        severity: 'warning', line: 5, col: 13, endCol: 17,
        place: 'in_method', name: 'bark', className: 'Dog', parentName: 'eat', parentLine: 2,
        useLine: 8, currentIndent: 8, expectedIndent: 4,
      }),
    ])
  })

  it('問題カードと実行時の照合に使う文言', () => {
    const [item] = toProblemItems(misplaced(NESTED))
    expect(item).toMatchObject({
      severity: 'warning',
      code: '字下げ',
      title: '「Dog」に「bark」というメソッドがありません（8行目で使っています）。',
      reference: 2,
      showIndent: true,
      runtimeMatch: "'Dog' object has no attribute 'bark'",
    })
    expect(item.reason).toContain('「eat」の中の関数')
    expect(item.hint).toContain('4 個')
  })

  it.each([
    ['self から呼ぶ', 'class A:\n    def f(self):\n        def g(self):\n            pass\n    def h(self):\n        self.g()\n'],
    ['変数に入れてから呼ぶ', `${NESTED.replace('Dog().bark()', 'd = Dog()\nd.bark()')}`],
  ])('%s', (_label, source) => {
    expect(misplaced(source)).toHaveLength(1)
  })

  it('__init__ が別のメソッドの中にある', () => {
    const source = 'class Dog:\n    def eat(self):\n        def __init__(self, name):\n            pass\n\nDog("ポチ")\n'
    const [d] = misplaced(source)
    expect(d).toMatchObject({ place: 'in_method', name: '__init__', useLine: 6 })
    expect(toProblemItems([d])[0].runtimeMatch).toBe('Dog() takes no arguments')
  })

  it('self 付きの def がクラスの外にある', () => {
    const source = 'class Dog:\n    def eat(self):\n        pass\n\ndef bark(self):\n    pass\n\nDog().bark()\n'
    expect(misplaced(source)).toEqual([
      expect.objectContaining({ place: 'outside_class', name: 'bark', line: 5, parentLine: 1, currentIndent: 0, expectedIndent: 4 }),
    ])
  })

  it('関数の中の関数を外から呼ぶ', () => {
    const [d] = misplaced('def eat():\n    def bark():\n        pass\n\nbark()\n')
    expect(d).toMatchObject({ place: 'in_function', name: 'bark', parentName: 'eat', useLine: 5 })
    expect(toProblemItems([d])[0].runtimeMatch).toBe("name 'bark' is not defined")
  })

  it.each([
    ['正しいクラス', 'class A:\n    def f(self):\n        pass\nA().f()\n'],
    ['内側の関数を外側が使う', 'class A:\n    def f(self):\n        def g():\n            pass\n        g()\nA().g()\n'],
    ['内側の関数を返す', 'def f():\n    def g():\n        pass\n    return g\ng = f()\ng()\n'],
    ['呼んでいない', 'class A:\n    def f(self):\n        def g(self):\n            pass\n'],
    ['親クラスがある', 'class A(B):\n    def f(self):\n        def g(self):\n            pass\nA().g()\n'],
    ['__getattr__', 'class A:\n    def __getattr__(self, n):\n        def g(self):\n            pass\nA().g()\n'],
    ['setattr', 'class A:\n    def f(self):\n        def g(self):\n            pass\nsetattr(A, "g", 1)\nA().g()\n'],
    ['後から代入', 'class A:\n    def f(self):\n        def g(self):\n            pass\n        self.g = 1\nA().g()\n'],
    ['クラス変数', 'class A:\n    g = 1\n    def f(self):\n        def g(self):\n            pass\nA().g\n'],
    ['デコレータ付きクラス', '@d\nclass A:\n    def f(self):\n        def g(self):\n            pass\nA().g()\n'],
    ['変数を複数回束縛', `class A:\n    def f(self):\n        def g(self):\n            pass\nx = A()\nx = 1\nx.g()\n`],
    ['引数なしの __init__ なしで呼ばない', 'class A:\n    def f(self):\n        pass\nA()\n'],
  ])('出さない: %s', (_label, source) => {
    expect(misplaced(source)).toEqual([])
  })
})
