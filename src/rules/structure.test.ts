import { beforeAll, describe, expect, it } from 'vitest'
import type { PyodideInterface } from 'pyodide'
import { checkSource, loadRulesPython } from './rulesTestHarness'

let py: PyodideInterface

beforeAll(async () => {
  py = await loadRulesPython()
}, 60_000)

const found = (source: string) => checkSource(py, source).filter(d => d.kind === 'rule')
const errors = (source: string): string[] => found(source).filter(d => d.severity === 'error').map(d => d.code!)

const CLASS = 'class P:\n    def __init__(self):\n        self.hp = 1\n'

describe('追加の違反: 指摘する', () => {
  it.each([
    ['confusing_name', 'l = [1]'],
    ['confusing_name', 'def f(l):\n    return l'],
    ['global_statement', 'score = 0\ndef add():\n    global score\n    score += 1\nadd()'],
    ['deep_nesting', 'for a in range(2):\n    for b in range(2):\n        if a:\n            if b:\n                print(a)'],
    ['deep_nesting', 'def f(a):\n    if a:\n        pass\n    else:\n        if a:\n            for b in a:\n                if b:\n                    print(b)'],
    ['loop_mutation', 'a = [1, 2]\nfor x in a:\n    a.remove(x)'],
    ['loop_mutation', 'a = [1, 2]\nfor x in a:\n    a.pop()'],
    ['loop_mutation', 'a = [1, 2]\nfor x in a:\n    del a[0]'],
    ['missing_return', 'def f(x):\n    if x > 0:\n        return x'],
    ['missing_return', 'def f(x):\n    if x > 0:\n        return x\n    else:\n        print(x)'],
    ['duplicate_function', 'def f():\n    return 1\ndef f():\n    return 2'],
    ['duplicate_function', 'class A:\n    def go(self):\n        pass\n    def go(self):\n        pass'],
    ['range_len', 'a = [1, 2]\nfor i in range(len(a)):\n    print(a[i])'],
    ['range_len', 'a = [1]\nfor i in range(len(a)):\n    print(a[i])\nfor i in range(3):\n    print(i)'],
    ['return_bool', 'def is_big(n):\n    if n > 1:\n        return True\n    else:\n        return False'],
    ['return_bool', 'def is_even(n):\n    if n % 2 == 0:\n        return True\n    return False'],
    ['attribute_outside_init', `${CLASS}    def heal(self):\n        self.power = 1`],
  ])('%s: %s', (code, source) => {
    expect(errors(source)).toContain(code)
  })

  it.each([
    'a.append(x)', 'a.extend([x])', 'a.insert(0, x)', 'a += [x]',
  ])('ループ中の要素の追加は、実行を止めない提案にする: %s', statement => {
    const result = found(`a = [1, 2]\nfor x in a:\n    if x > 9:\n        ${statement}`)
    expect(result.map(d => [d.code, d.severity])).toEqual([['loop_append', 'warning']])
  })

  it('直し方に使う値を返す', () => {
    const params = (source: string, code: string) => found(source).find(d => d.code === code)?.params
    expect(params('def is_big(n):\n    if n > 1:\n        return False\n    return True', 'return_bool'))
      .toEqual({ suggestion: 'not n > 1', negated: 'yes' })
    expect(params('def is_big(n):\n    if n == None:\n        return True\n    return False', 'return_bool'))
      .toEqual({ suggestion: '', negated: '' })
    expect(params('def f():\n    pass\ndef f():\n    pass', 'duplicate_function')).toEqual({ name: 'f', line: '1' })
  })
})

describe('追加の違反: 出さない', () => {
  it.each([
    ['ほかの 1 文字の名前', 'x = 1\ni = 2\nO = "O"'],
    ['コールバックの global', 'count = 0\ndef up():\n    global count\n    count += 1\nscreen.onkey(up, "Up")'],
    ['メソッドのコールバック', 'n = 0\nclass A:\n    def go(self):\n        global n\n        n = 1\n    def bind(self, screen):\n        screen.onclick(self.go)'],
    ['ゲームの while は数えない', 'while True:\n    for e in range(3):\n        if e == 1:\n            if e:\n                print(e)'],
    ['main の中のゲームループ', 'if __name__ == "__main__":\n    while True:\n        for e in range(3):\n            if e == 1:\n                if e:\n                    print(e)'],
    ['elif は深くしない', 'for a in range(2):\n    for b in range(2):\n        if a:\n            pass\n        elif b:\n            pass\n        elif a:\n            pass'],
    ['remove してすぐ break', 'a = [1, 2]\nfor x in a:\n    if x:\n        a.remove(x)\n        break'],
    ['コピーを回す', 'a = [1, 2]\nfor x in a[:]:\n    a.remove(x)'],
    ['並べ替え', 'a = [[2, 1]]\nfor x in a:\n    x.sort()\n    a.sort()'],
    ['型の分からない引数', 'def f(a):\n    for x in a:\n        a.remove(x)'],
    ['尽くしている elif', 'def f(n):\n    if n > 0:\n        return 1\n    elif n <= 0:\n        return 2'],
    ['else の中の if で尽くす', 'def f(a):\n    if a > 0:\n        return 1\n    else:\n        if a <= 0:\n            return 2'],
    ['elif の後の else の中の if', 'def f(a):\n    if a > 0:\n        return 1\n    elif a < 0:\n        return 2\n    else:\n        if a == 0:\n            return 3'],
    ['並んだ if', 'def f(n):\n    if n:\n        return 1\n    m = 2\n    if not n:\n        return m'],
    ['for で終わる', 'def f(n):\n    for d in range(2, n + 1):\n        if n % d == 0:\n            return d'],
    ['例外で終わる', 'def fail():\n    raise ValueError\ndef f(n):\n    if n:\n        return n\n    else:\n        fail()'],
    ['値を返さない', 'def f(n):\n    if n:\n        return'],
    ['定義の間で使う', 'def f():\n    pass\nf()\ndef f():\n    pass'],
    ['property', 'class A:\n    @property\n    def v(self):\n        return 1\n    @v.setter\n    def v(self, x):\n        pass'],
    ['分岐ごとの定義', 'x = 1\nif x:\n    def f():\n        pass\nelse:\n    def f():\n        pass'],
    ['要素を書き換える', 'a = [1]\nfor i in range(len(a)):\n    a[i] = a[i] + 1'],
    ['添字も使う', 'a = [1]\nfor i in range(len(a)):\n    print(i, a[i])'],
    ['隣の要素', 'a = [1]\nfor i in range(len(a) - 1):\n    print(a[i + 1])'],
    ['ループの後で使う', 'a = [1]\nfor i in range(len(a)):\n    print(a[i])\nprint(i)'],
    ['型の分からない range', 'def f(d):\n    for i in range(len(d)):\n        print(d[i])'],
    ['bool でない条件', 'def has_any(items):\n    if items:\n        return True\n    return False'],
    ['ガード節の並び', 'def is_ok(n):\n    if n < 0:\n        return False\n    if n > 9:\n        return True\n    return False'],
    ['reset で作る', 'class A:\n    def __init__(self):\n        self.reset()\n    def reset(self):\n        self.score = 0'],
    ['クラス本体で宣言', 'class A:\n    score: int\n    def __init__(self):\n        pass\n    def add(self):\n        self.score = 1'],
    ['self を渡す', 'class A:\n    def __init__(self, game):\n        game.add(self)\n    def go(self):\n        self.score = 1'],
    ['継承', 'class B(Base):\n    def __init__(self):\n        pass\n    def go(self):\n        self.score = 1'],
    ['関数の中でループの後に使う', 'def find(t):\n    names = ["a"]\n    for i in range(len(names)):\n        if names[i] == t:\n            break\n    return i'],
    ['setter が作る属性', 'class P:\n    def __init__(self, hp):\n        self.hp = hp\n    @property\n    def hp(self):\n        return self._hp\n    @hp.setter\n    def hp(self, v):\n        self._hp = v\n    def damage(self, n):\n        self._hp -= n'],
    ['None を許す型ヒント', 'def f(x: int) -> int | None:\n    if x > 0:\n        return x'],
    ['__exit__', 'class A:\n    def __exit__(self, t, v, tb):\n        if t is ValueError:\n            return True'],
    ['キーのコールバック', 'def on_key(event):\n    if event.char == "a":\n        return "break"\nroot.bind("<Key>", on_key)'],
    ['lambda から呼ぶコールバック', 'def on_key(e):\n    if e:\n        return "break"\nroot.bind("<Key>", lambda e: on_key(e))'],
    ['先に終了する', 'import sys\ndef f(n):\n    if n < 0:\n        sys.exit()\n    if n >= 0:\n        return n'],
    ['lambda から間接に呼ぶ', 'count = 0\ndef update():\n    global count\n    count += 1\ndef click(n):\n    update()\nbutton(command=lambda: click(1))'],
    ['__enter__ で作る', 'class A:\n    def __init__(self):\n        pass\n    def __enter__(self):\n        self.value = 1\n    def go(self):\n        self.value = 2'],
  ])('%s', (_label, source) => {
    expect(errors(source)).toEqual([])
  })

  it('ほかのファイルが読むファイルの return は出さない', () => {
    const files = { 'main.py': 'from pkg import (\n    game,\n)' }
    const source = 'def on_key(e):\n    if e:\n        return "break"'
    expect(checkSource(py, source, true, 'pkg/game.py', files).filter(d => d.severity === 'error')).toEqual([])
  })

  it('ほかのファイルが読むファイルの global は出さない', () => {
    const files = { 'main.py': 'import game\nonkey(game.move, "Up")' }
    const source = 'score = 0\ndef move():\n    global score\n    score += 1'
    expect(checkSource(py, source, true, 'game.py', files).filter(d => d.severity === 'error')).toEqual([])
  })
})
