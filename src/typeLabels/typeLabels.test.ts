import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadPyodide, type PyodideInterface } from 'pyodide'

// 本番と同じ Pyodide 同梱の jedi で、型の推論を検証する
let py: PyodideInterface

beforeAll(async () => {
  py = await loadPyodide()
  await py.loadPackage(['jedi'], { messageCallback: () => undefined })
  py.runPython(readFileSync(new URL('./typeLabels.py', import.meta.url), 'utf-8'))
}, 120_000)

interface RawLabel { line: number; col: number; endCol: number; name: string; type: string }

function run(source: string): { status: string; labels?: RawLabel[] } {
  const fn = py.globals.get('_narapy_type_labels')
  try {
    return JSON.parse(fn(source) as string) as { status: string; labels?: RawLabel[] }
  } finally {
    fn.destroy()
  }
}

/** 最後の行の代入先の型。出さないときは undefined */
function lastType(source: string): string | undefined {
  const last = source.split('\n').length
  return (run(source).labels ?? []).find((label) => label.line === last)?.type
}

const PRICE = 'price = int(input())\n'

describe('型の推論', () => {
  it.each([
    ['x = 1', 'int'],
    ['x = 1.5', 'float'],
    ['x = "a"', 'str'],
    ['x = [1]', 'list'],
    ['x = {"a": 1}', 'dict'],
    ['x = None', 'None'],
    ['x = (1, "a")', 'tuple(int,str)'],
    ['x = 1, 2.5', 'tuple(int,float)'],
    ['def f():\n    return 1, "a"\nx = f()', 'tuple(int,str)'],
    ['x = (1, 2, 3, 4, 5)', 'tuple'],
    ['def f(a):\n    x = (a, 1)', 'tuple'],
    ['x = input()', 'str'],
    ['x = int(input())', 'int'],
    ['class Dog:\n    pass\np = Dog()', 'Dog'],
    ['n = 3\nx = n / 2', 'float'],
    [`${PRICE}x = price + 1`, 'int'],
    [`${PRICE}x = price * 2`, 'int'],
    [`${PRICE}x = price > 1.5`, 'bool'],
  ])('%s → %s', (source, expected) => {
    const code = source.endsWith(':') ? `${source}\n    pass` : source
    // 代入先（for は変数）は、その文の先頭の名前
    const found = (run(code).labels ?? []).find((l) => l.line === source.split('\n').length)?.type
    expect(found).toBe(expected)
  })

  // 誤った型は出さない（出せないのはよい）
  it.each([
    [`${PRICE}x = price * 1.1`, 'float'],
    [`${PRICE}x = price + 0.5`, 'float'],
    [`${PRICE}x = price - 0.5`, 'float'],
    [`${PRICE}x = price // 0.5`, 'float'],
    [`${PRICE}x = price % 0.5`, 'float'],
    [`${PRICE}x = price ** 0.5`, 'float'],
    [`${PRICE}x = price * "a"`, 'str'],
    [`${PRICE}x = price * [0]`, 'list'],
    [`${PRICE}tax = price * 1.1\nx = tax + 100`, 'float'],
    ['x = 3 * float(input())', 'float'],
    ['n = 3\nx = n * float(input())', 'float'],
    [`${PRICE}price += 1.5\nx = price`, 'float'],
    ['total = 0\nfor p in [1.5, 2.5]:\n    total += p\nx = total', 'float'],
    ['total = 0\nfor p in [1.5, 2.5]:\n    total += p\nx = total / 2', 'float'],
    ['nums = [1, 2]\nys = [v * 1.1 for v in nums]\nx = ys[0]', 'float'],
    ['def area(r):\n    return r * r * 3.14\nx = area(2)', 'float'],
    ['def f(r):\n    return r * 3\nx = f(float(input()))', 'float'],
    ['def f(r):\n    y = r * 3\n    x = y', 'float'],
    ['n = int(input())\nif n:\n    u = 1\nelse:\n    u = "s"\nx = u', 'str'],
  ])('%s → %s か、何も出さない', (source, truth) => {
    expect([truth, undefined]).toContain(lastType(source))
  })
})

describe('使う箇所', () => {
  it('使う箇所にも出す。関数やモジュールの名前には出さない', () => {
    const labels = run('import math\nx = 1\nprint(math, x)').labels ?? []
    expect(labels.map((l) => `${l.line}:${l.name}=${l.type}`)).toEqual(['2:x=int', '3:x=int'])
  })

  /** 最後の行に出た x の型 */
  const useType = (source: string): string | undefined => {
    const last = source.split('\n').length
    return (run(source).labels ?? []).find((l) => l.line === last && l.name === 'x')?.type
  }

  it.each([
    ['x = 1\nx = "a"\nprint(x)', 'str'],
    ['x = 0\nx += 1.5\nprint(x)', 'float'],
    ['x = 0\nfor p in [1.5]:\n    x += p\nprint(x)', 'float'],
    ['x = 0\nwhile input():\n    x = x + 0.5\nprint(x)', 'float'],
    ['x = 1\nif input():\n    x = "a"\nprint(x)', 'str'],
    ['x = 1\ndef f():\n    global x\n    x = "a"\nf()\nprint(x)', 'str'],
    ['def f(x=0):\n    print(x)\nf(1.5)', 'float'],
  ])('%j は %s か、何も出さない', (source, truth) => {
    const shown = source.startsWith('def f(x')
      ? (run(source).labels ?? []).find((l) => l.line === 2)?.type
      : useType(source)
    expect([truth, undefined]).toContain(shown)
  })
})

describe('ループの中と None', () => {
  /** 指定の行の、その名前に出た型すべて */
  const typesAt = (source: string, line: number, name: string): string[] =>
    (run(source).labels ?? []).filter((l) => l.line === line && l.name === name).map((l) => l.type)

  it.each([
    ['total = 0\nfor p in [1.5, 2.5]:\n    total = total + p', 3, 'total', ['int']],
    ['x = 0\nfor p in [1.5]:\n    print(x)\n    x += p', 3, 'x', ['int']],
    ['ans = None\nwhile ans != "q":\n    ans = input()', 2, 'ans', ['None']],
    ['def find(items):\n    found = None\n    for v in items:\n        if v > 1:\n            found = v\n    return found', 6, 'found', ['None']],
    ['x = 10 ** -2\nprint(x)', 2, 'x', ['int']],
  ])('%j の %i 行目の %s に誤った型を出さない', (source, line, name, wrong) => {
    for (const type of wrong) expect(typesAt(source, line, name)).not.toContain(type)
  })

  it('型の変わらないカウンタは、ループの中でも出る', () => {
    expect(typesAt('i = 0\nwhile i < 3:\n    i += 1', 2, 'i')).toEqual(['int'])
  })
  it('再帰関数があっても結果を返す', () => {
    const source = 'def fact(n):\n    return 1 if n < 2 else n * fact(n - 1)\nx = fact(3)'
    expect(run(source).status).toBe('ok')
  })
  it('型の推論のあとも、補完は片方が不明な文字列の候補を出す', () => {
    run('x = 1')
    py.globals.set('_code', 'def f(name):\n    s = "a: " + name\n    s.')
    const names = py.runPython('import jedi\n",".join(c.name for c in jedi.Script(code=_code).complete(3, 6))') as string
    expect(names.split(',')).toContain('upper')
  })
})

describe('ループ変数', () => {
  const found = (source: string): string[] =>
    (run(source).labels ?? []).map((l) => `${l.line}:${l.name}=${l.type}`)

  it('range なら回数、それ以外はイテレータ。ループの中で使う箇所も同じ', () => {
    expect(found('for i in range(3):\n    print(i)')).toEqual(['1:i=narapy_loop_count', '2:i=narapy_loop_count'])
    expect(found('for c in "ab":\n    print(c)')).toEqual(['1:c=narapy_iterator', '2:c=narapy_iterator'])
  })
  it('ループの外と、中で代入し直した変数の使用は型のまま', () => {
    expect(found('for i in range(3):\n    pass\nprint(i)')).toContain('3:i=int')
    expect(found('for c in "ab":\n    c = 1\n    print(c)')).not.toContain('3:c=narapy_iterator')
  })
  it('内包表記の中の使用', () => {
    expect(found('[j for j in range(2)]')).toEqual(['1:j=narapy_loop_count', '1:j=narapy_loop_count'])
  })
  it('複数の変数と内包表記も同じ', () => {
    expect(found('for k, v in zip("a", "b"):\n    pass')).toEqual(['1:k=narapy_iterator', '1:v=narapy_iterator'])
    expect(found('[j for j in range(2)]')).toContain('1:j=narapy_loop_count')
  })
})

describe('別ファイル', () => {
  it('分けたファイルのクラスと関数の型も出る。sys.path は変えない', () => {
    py.FS.mkdirTree('/narapy_project/pkg')
    py.FS.writeFile('/narapy_project/player.py', 'class Player:\n    pass\ndef speed():\n    return 5\n')
    py.FS.writeFile('/narapy_project/pkg/item.py', 'class Item:\n    pass\n')
    // Worker はファイルを書いた後に _refresh_modules() で同じことをする
    py.runPython('import importlib, jedi; importlib.invalidate_caches(); jedi.cache.clear_time_caches(True)')
    const source = 'from player import Player, speed\nfrom pkg.item import Item\np = Player()\ns = speed()\ni = Item()'
    expect((run(source).labels ?? []).map((l) => l.type)).toEqual(['Player', 'int', 'Item'])
    expect(py.runPython('import sys; "/narapy_project" in sys.path')).toBe(false)
  })
})

describe('長いコード', () => {
  it('後半の行にも出る（jedi の推論回数の上限に当たらない）', () => {
    const block = (i: number): string =>
      `a${i} = int(input())\nb${i} = a${i} * 1.1\nfor v${i} in [1, 2]:\n    b${i} += v${i}\nprint(a${i}, b${i}, v${i})\n`
    const source = Array.from({ length: 20 }, (_, i) => block(i)).join('')
    expect(run(source).labels?.at(-1)?.line).toBe(100)
  })
})

describe('位置', () => {
  it('日本語や絵文字があっても UTF-16 の列で返す', () => {
    expect(run('a = "😀"; 値段 = 1').labels).toEqual([
      { line: 1, col: 1, endCol: 2, name: 'a', type: 'str' },
      { line: 1, col: 11, endCol: 13, name: '値段', type: 'int' },
    ])
  })
  it('構文エラーは syntax_error', () => {
    expect(run('x = (').status).toBe('syntax_error')
  })
})
