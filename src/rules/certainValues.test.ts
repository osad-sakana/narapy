import { beforeAll, describe, expect, it } from 'vitest'
import type { PyodideInterface } from 'pyodide'
import { checkSource, loadRulesPython } from './rulesTestHarness'

let py: PyodideInterface

beforeAll(async () => {
  py = await loadRulesPython()
}, 60_000)

const errors = (source: string): (string | undefined)[] =>
  checkSource(py, source, false).filter((d) => d.kind === 'runtime_error').map((d) => d.code)

describe('def や import を挟んでも値を覚えている', () => {
  it.each([
    ['zero_division', 'x = 0\ndef f():\n    pass\nprint(1 / x)'],
    ['zero_division', 'x = 0\nimport math\nprint(1 / x)'],
    ['zero_division', 'x = 0\nfrom math import pi\nprint(1 / x)'],
    ['index', 'a = [1]\ndef f(n=1):\n    return n\nprint(a[3])'],
  ])('%s: %j', (code, source) => {
    expect(errors(source)).toEqual([code])
  })

  it.each([
    'x = 0\ndef x():\n    pass\nprint(1 / x)',
    'x = 0\nimport x\nprint(1 / x)',
    'x = 0\nfrom m import y as x\nprint(1 / x)',
    'a = []\ndef f(n=a.append(1)):\n    pass\nprint(a[0])',
    'a = []\ndef f(n: a.append(1)):\n    pass\nprint(a[0])',
    'x = 0\nclass C:\n    global x\n    x = 1\nprint(1 / x)',
    'x = 0\ndef f():\n    global x\n    x = 1\nf()\nprint(1 / x)',
  ])('出さない: %j', (source) => {
    expect(errors(source)).toEqual([])
  })
})

describe('値を追って見つけるエラー', () => {
  it.each([
    ['zero_division', 'print(1 / int("0"))'],
    ['zero_division', 'n = int("0")\nprint(1 / n)'],
    ['zero_division', 'print(1 / float("0"))'],
    ['zero_division', 'divmod(1, 0)'],
    ['zero_division', 'a, b = 1, 0\nprint(a / b)'],
    ['zero_division', 'x = [1, 0]\nprint(1 / x[1])'],
    ['index', 'a = [0] * 3\nprint(a[3])'],
    ['index', 'a = 3 * [0]\na[3] = 1'],
    ['index', 'a = [1] + [2]\nprint(a[2])'],
    ['index', 'a = [[1, 2], [3]]\nprint(a[1][1])'],
    ['index', 'a = [[0] * 2] * 3\nprint(a[3])'],
    ['unpack', 'a, b = [1]'],
    ['unpack', 'a, b = 1, 2, 3'],
    ['unpack', 'x = "abc"\na, b = x'],
    ['unpack', 'a, b, *c = [1]'],
    ['not_callable', '2(3)'],
    ['not_callable', 'print("a"())'],
  ])('%s: %j', (code, source) => {
    expect(errors(source)).toEqual([code])
  })

  it.each([
    'a = [0] * 3\nprint(a[2])',
    'a, *b = [1]\nprint(b)',
    'a, b = input().split()',
    'a = [[1], [2]]\nrow = a[0]\nrow += [5]\nprint(a[0][1])',
    'a = [[1], [2]]\nrow = a[0]\nrow.append(5)\nprint(a[0][1])',
    'a = [[1]]\nb = [a[0]]\nb[0] += [2]\nprint(a[0][1])',
    'r = [1]\na = [r]\nr += [2]\nprint(a[0][1])',
    't = ([1],)\nu, = t\nu += [2]\nprint(t[0][1])',
    't = ([1],)\nu = t\nu[0].append(2)\nprint(t[0][1])',
    'a = [[1]]\nb, = a\nb += [2]\nprint(a[0][1])',
    'a = [[1]]\nb = a + []\nc = b[0]\nc += [2]\nprint(a[0][1])',
    'a = [[1]]\nb = sorted(a)\nc = b[0]\nc += [2]\nprint(a[0][1])',
    'a = [[1]]\nb = [r for r in a]\nc = b[0]\nc += [2]\nprint(a[0][1])',
    'x = [0]\nx[0] = 1\nprint(1 / x[0])',
    'q = [1, 2, 3]\na, b, c = q + [q.pop(0)]',
    'q = [0, 1, 2]\nr = q + [q.pop(0)]\nprint(1 / r[0])',
    'q = [1, 2]\nr = q + [q.append(3)]\nprint(r[3])',
    'a = [1]\nb = a * len([a.append(2)])\nprint(b[1])',
    'a = [1]\nprint(a[len([a.append(2)])])',
    'a, (a, b) = 0, (1, 2)\nprint(1 / a)',
    'def g():\n    global x\n    x = 5\n    return 0\ny = [0]\nx, y[g()] = 0, 1\nprint(1 / x)',
    'y = [0, 0]\nx, y[(x := 1)] = 0, 5\nprint(1 / x)',
    'a = [1]\na[1:] = b, c = a\nprint(b, c)',
    'x = 0\ndef f():\n    global x\n    x = 1\nd = {1: f(), 1 / x: 2}',
    'x = 0\nf"{1:{(x := 5)}}"\nprint(1 / x)',
    'x = 0\ny: (x := 1) = 0\nprint(1 / x)',
  ])('出さない: %j', (source) => {
    expect(errors(source)).toEqual([])
  })
})

it('tuple を重ねても時間がかからない', () => {
  const source = `t = (1,)\n${'t = (t, t)\n'.repeat(40)}print(1)`
  expect(errors(source)).toEqual([])
}, 5_000)
