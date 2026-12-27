import { describe, expect, it } from 'vitest'
import { syntaxChips as scanChips, type Chip } from './scan'

/** 呼び出しのチップは「関数の呼び出し」の describe で確かめる。ほかのテストでは除く */
const isCall = (chip: Chip): boolean => chip.label === '関数を実行' || chip.label.startsWith('関数を実行し、戻り値を得る')
const syntaxChips = (source: string): Chip[] => scanChips(source).filter((chip) => !isCall(chip))

/** チップごとに「文字=ラベル」の形にする（ラベルなしのチップは除く） */
function labeled(source: string): string[] {
  const lines = source.split('\n')
  return syntaxChips(source)
    .filter((chip) => chip.label !== '')
    .map((chip) => `${lines[chip.line - 1].slice(chip.startColumn - 1, chip.endColumn - 1)}=${chip.label}`)
}

function all(source: string): string[] {
  const lines = source.split('\n')
  return syntaxChips(source).map(
    (chip) => `${lines[chip.line - 1].slice(chip.startColumn - 1, chip.endColumn - 1)}:${chip.kind}`,
  )
}

describe('変数', () => {
  it('global / nonlocal / del', () => {
    expect(labeled('global x')).toEqual(['global=グローバル変数を使う'])
    expect(labeled('nonlocal x')).toEqual(['nonlocal=外側の変数を使う'])
    expect(labeled('del x')).toEqual(['del=変数を削除'])
  })
})

describe('関数・クラス', () => {
  it('def / return / lambda', () => {
    expect(labeled('def f(a):\n    return a')).toEqual(['def=関数を作る', 'return=呼び出し元に返す'])
    expect(labeled('f = lambda x: x')).toEqual(['==代入', 'lambda=名前なしの関数を作る'])
  })
  it('-> は返す型', () => {
    expect(labeled('def f() -> int:\n    pass')).toEqual(['def=関数を作る', '->=返す型', 'pass=何もしない'])
  })
  it('デコレータの @ は行頭だけ。式の中は行列積', () => {
    expect(labeled('@cache\ndef f(): pass')).toEqual(['@=関数に機能を足す', 'def=関数を作る', 'pass=何もしない'])
    expect(labeled('c = a @ b')).toEqual(['==代入', '@=行列積'])
  })
  it('class / self / cls / __init__', () => {
    const source = 'class A:\n    def __init__(self):\n        self.x = 1'
    expect(labeled(source)).toEqual([
      'class=クラスを作る', 'def=関数を作る', '__init__=コンストラクタ', 'self=自分自身', 'self=自分自身', '==代入',
    ])
    expect(labeled('class A:\n    @classmethod\n    def m(cls):\n        return cls')).toContain('cls=このクラス')
  })
  it('self は第 1 引数にあるときだけ。属性名や普通の変数には付けない', () => {
    expect(labeled('self = 1')).toEqual(['==代入'])
    expect(labeled('def f(a):\n    return a.self')).toEqual(['def=関数を作る', 'return=呼び出し元に返す'])
  })
})

describe('分岐', () => {
  it('if / elif / else', () => {
    expect(labeled('if a:\n    pass\nelif b:\n    pass\nelse:\n    pass')).toEqual([
      'if=もし', 'pass=何もしない', 'elif=でなくて、もし', 'pass=何もしない', 'else=でなければ', 'pass=何もしない',
    ])
  })
  it('式の if / else（三項）', () => {
    expect(labeled('y = 1 if c else 2')).toEqual(['==代入', 'if=なら', 'else=でなければ'])
  })
  it('内包表記の if は絞り込む', () => {
    expect(labeled('[x for x in xs if x]')).toEqual(['for=リストで繰り返す', 'if=絞り込む'])
  })
  it('match / case（文脈で判定）', () => {
    expect(labeled('match x:\n    case 1:\n        pass')).toEqual(['match=場合分け', 'case=当てはまれば', 'pass=何もしない'])
  })
  it('match / case は名前として使われていたら付けない', () => {
    expect(labeled('match = 1\ncase = 2\nre.match(x)')).toEqual(['==代入', '==代入'])
    expect(labeled('match(x)')).toEqual([])
  })
  it('case の if はガード、| は または', () => {
    expect(labeled('match x:\n    case 1 | 2 if y:\n        pass')).toEqual([
      'match=場合分け', 'case=当てはまれば', '|=または', 'if=ただし', 'pass=何もしない',
    ])
  })
})

describe('繰り返し', () => {
  it('for は range なら回数、それ以外はリスト。in にはラベルなし', () => {
    expect(labeled('for i in range(3):\n    pass')).toEqual(['for=回数で繰り返す', 'pass=何もしない'])
    expect(labeled('for x in xs:\n    pass')).toEqual(['for=リストで繰り返す', 'pass=何もしない'])
    expect(all('for x in xs:\n    pass')).toContain('in:loop')
  })
  it('while / break / continue', () => {
    expect(labeled('while a:\n    break\n    continue')).toEqual(['while=条件で繰り返す', 'break=ループを抜ける', 'continue=次の回へ'])
  })
  it('for … else / while … else', () => {
    expect(labeled('for x in xs:\n    pass\nelse:\n    pass')).toContain('else=最後まで回ったら')
    expect(labeled('while a:\n    pass\nelse:\n    pass')).toContain('else=最後まで回ったら')
  })
  it('async for', () => {
    expect(labeled('async def f():\n    async for x in xs:\n        pass')).toEqual([
      'async=非同期', 'def=関数を作る', 'async=非同期', 'for=リストで繰り返す', 'pass=何もしない',
    ])
  })
})

describe('論理・比較', () => {
  it('and / or / not', () => {
    expect(labeled('a and b or not c')).toEqual(['and=かつ', 'or=または', 'not=ではない'])
  })
  it('比較演算子', () => {
    expect(labeled('a == b != c < d <= e > f >= g')).toEqual([
      '===等しい', '!==等しくない', '<=未満', '<==以下', '>=超', '>==以上',
    ])
  })
  it('is / is not / in / not in', () => {
    expect(labeled('a is b')).toEqual(['is=同じ物'])
    expect(labeled('a is not b')).toEqual(['is not=同じ物でない'])
    expect(labeled('a in b')).toEqual(['in=含まれる'])
    expect(labeled('a not in b')).toEqual(['not in=含まれない'])
  })
})

describe('代入', () => {
  it('= と複合代入', () => {
    expect(labeled('a = 1')).toEqual(['==代入'])
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['+=', '足して代入'], ['-=', '引いて代入'], ['*=', '掛けて代入'], ['/=', '割って代入'],
      ['//=', '切り捨て割って代入'], ['%=', '余りを代入'], ['**=', 'べき乗して代入'], ['@=', '行列積を代入'],
      ['&=', 'ビット積を代入'], ['|=', 'ビット和を代入'], ['^=', 'XORを代入'],
      ['<<=', '左シフトして代入'], ['>>=', '右シフトして代入'],
    ]
    for (const [op, label] of cases) expect(labeled(`a ${op} 1`)).toEqual([`${op}=${label}`])
  })
  it('海象演算子', () => {
    expect(labeled('if (n := 3):\n    pass')).toEqual(['if=もし', ':==式の中で代入', 'pass=何もしない'])
  })
  it('引数の = は代入と区別する', () => {
    expect(labeled('f(a=1)')).toEqual(['==引数に指定'])
    expect(labeled('def f(a=1):\n    pass')).toEqual(['def=関数を作る', '==なければこの値', 'pass=何もしない'])
  })
  it('注釈つき代入は代入', () => {
    expect(labeled('x: int = 3')).toEqual(['==代入'])
  })
})

describe('例外・インポート・流れ', () => {
  it('try / except / else / finally / raise / assert', () => {
    const source = 'try:\n    pass\nexcept E as e:\n    raise\nelse:\n    pass\nfinally:\n    assert x'
    expect(labeled(source)).toEqual([
      'try=試す', 'pass=何もしない', 'except=エラーなら', 'as=として受け取る', 'raise=エラーを出す',
      'else=エラーがなければ', 'pass=何もしない', 'finally=必ず実行', 'assert=確かめる',
    ])
  })
  it('raise … from', () => {
    expect(labeled('raise A from e')).toEqual(['raise=エラーを出す', 'from=原因は'])
  })
  it('import / from / as', () => {
    expect(labeled('import a as b')).toEqual(['import=モジュールを読み込む', 'as=別名'])
    expect(labeled('from a import b as c')).toEqual(['from=次から', 'import=モジュールを読み込む', 'as=別名'])
  })
  it('with … as', () => {
    expect(labeled('with open(f) as g:\n    pass')).toEqual(['with=後始末つきで使う', 'as=として使う', 'pass=何もしない'])
  })
  it('yield / yield from / await', () => {
    expect(labeled('yield 1')).toEqual(['yield=1つずつ返す'])
    expect(labeled('yield from xs')).toEqual(['yield from=中身を順に返す'])
    expect(labeled('await f()')).toEqual(['await=待つ'])
  })
})

describe('演算子', () => {
  it('// % ** とビット演算', () => {
    expect(labeled('a // b % c ** d')).toEqual(['//=切り捨て割り算', '%=割った余り', '**=べき乗'])
    expect(labeled('a & b | c ^ d << e >> f')).toEqual([
      '&=ビット積', '|=ビット和', '^=XOR', '<<=左シフト', '>>=右シフト',
    ])
    expect(labeled('~a')).toEqual(['~=反転'])
  })
  it('+ - * / は対象外', () => {
    expect(syntaxChips('a + b - c * d / e')).toEqual([])
  })
  it('*args / **kwargs はまとめる、呼び出しでは展開', () => {
    expect(labeled('def f(*a, **k):\n    pass')).toEqual(['def=関数を作る', '*=まとめる', '**=まとめる', 'pass=何もしない'])
    expect(labeled('f(*a, **k)')).toEqual(['*=展開', '**=展開'])
    expect(labeled('a, *b = xs')).toEqual(['*=まとめる', '==代入'])
  })
  it('二項の * と、import * には付けない', () => {
    expect(labeled('x = a * b')).toEqual(['==代入'])
    expect(labeled('from a import *')).toEqual(['from=次から', 'import=モジュールを読み込む'])
  })
})

describe('かっこ・区切り', () => {
  it('かっこは灰色でラベルなし', () => {
    expect(all('f(a)[0]{1}')).toEqual(['(:bracket', '):bracket', '[:bracket', ']:bracket', '{:bracket', '}:bracket'])
  })
  it('スライスの : だけ灰色。見出しの : や辞書の : には付けない', () => {
    expect(all('xs[1:2]')).toEqual(['[:bracket', '::bracket', ']:bracket'])
    expect(all('d = {1: 2}')).toEqual(['=:assign', '{:bracket', '}:bracket'])
    expect(all('x: int')).toEqual([])
  })
})

describe('飛ばす部分', () => {
  it('文字列・コメントの中は読まない', () => {
    expect(labeled('x = "if for = in"  # while return')).toEqual(['==代入'])
  })
  it('接頭辞つき・三重引用符・複数行の文字列', () => {
    expect(labeled("a = r'if' + b'for' + u'in'")).toEqual(['==代入'])
    expect(labeled('s = """\nif x:\n    return\n"""\nreturn 1')).toEqual(['==代入', 'return=呼び出し元に返す'])
    expect(labeled('"""docstring if else"""\npass')).toEqual(['pass=何もしない'])
  })
  it('エスケープした引用符で文字列を閉じない', () => {
    expect(labeled('s = "a\\" if b" if c else d')).toEqual(['==代入', 'if=なら', 'else=でなければ'])
  })
  it('f 文字列の { } の中はコードとして読む', () => {
    expect(labeled('s = f"{a if b else c} if"')).toEqual(['==代入', 'if=なら', 'else=でなければ'])
    expect(labeled('s = f"{{if}} {x!r:>{w}}"')).toEqual(['==代入'])
    expect(labeled('s = f"{x=}"')).toEqual(['==代入'])
    expect(labeled('s = f"{"a" if x else "b"}"')).toEqual(['==代入', 'if=なら', 'else=でなければ'])
  })
  it('ドットの後ろ・名前の一部には付けない', () => {
    expect(labeled('x.print\nx.in_\ninfo = 1\nfor_ = 2')).toEqual(['==代入', '==代入'])
  })
  it('閉じていない文字列でも例外を出さず、次の行から読む', () => {
    expect(labeled('s = "abc\nreturn 1')).toEqual(['==代入', 'return=呼び出し元に返す'])
  })
})

describe('位置', () => {
  it('行・列は 1 始まりで、複数行のあとも正しい', () => {
    expect(syntaxChips('a = 1\nif b:\n    pass')).toEqual([
      { line: 1, startColumn: 3, endColumn: 4, kind: 'assign', label: '代入' },
      { line: 2, startColumn: 1, endColumn: 3, kind: 'branch', label: 'もし' },
      { line: 3, startColumn: 5, endColumn: 9, kind: 'branch', label: '何もしない' },
    ])
  })
  it('CRLF でも列がずれない', () => {
    expect(syntaxChips('a = 1\r\nreturn')[1]).toMatchObject({ line: 2, startColumn: 1, endColumn: 7 })
  })
  it('日本語の識別子・文字列のあとでもずれない', () => {
    expect(syntaxChips('名前 = "あ" if x else 1')[1]).toMatchObject({ startColumn: 10, endColumn: 12 })
  })
  it('括弧内の改行・バックスラッシュ継続でも論理行が続く', () => {
    expect(labeled('x = (1 if a\n     else 2)')).toEqual(['==代入', 'if=なら', 'else=でなければ'])
    expect(labeled('x = 1 \\\n  if a else 2')).toEqual(['==代入', 'if=なら', 'else=でなければ'])
  })
})

describe('空のかっこ', () => {
  const joins = (source: string): Array<string | undefined> => syntaxChips(source).map((chip) => chip.join)

  it('隣り合う () [] {} は 2 つのチップに join の印を付けて 1 つの帯に見せる', () => {
    expect(all('f()')).toEqual(['(:bracket', '):bracket'])
    expect(joins('f()')).toEqual(['start', 'end'])
    expect(joins('x = []')).toEqual([undefined, 'start', 'end'])
    expect(joins('d = {}')).toEqual([undefined, 'start', 'end'])
  })

  it('間に文字があるかっこは join しない', () => {
    expect(joins('f(a)')).toEqual([undefined, undefined])
    expect(joins('f( )')).toEqual([undefined, undefined])
  })

  it('異なる種類のかっこは join しない', () => {
    expect(joins('f(]')).toEqual([undefined, undefined])
  })
})

describe('関数の呼び出し', () => {
  const calls = (source: string): string[] => {
    const lines = source.split('\n')
    return scanChips(source).filter(isCall).map((c) => `${lines[c.line - 1].slice(c.startColumn - 1, c.endColumn - 1)}=${c.label}`)
  }

  it('単独の呼び出しは「関数を実行」', () => {
    expect(calls('def f():\n    pass\nf()')).toEqual(['f=関数を実行'])
  })
  it('値として使うと「関数を実行し、戻り値を得る」。分かる型だけ付ける', () => {
    expect(calls('x = foo()')).toEqual(['foo=関数を実行し、戻り値を得る'])
    expect(calls('x = len(a)')).toEqual(['len=関数を実行し、戻り値を得る(int)'])
    expect(calls('def f() -> int:\n    return 1\nx = f()')).toEqual(['f=関数を実行し、戻り値を得る(int)'])
    expect(calls('def g():\n    return 1\nx = g()')).toEqual(['g=関数を実行し、戻り値を得る'])
  })
  it('入れ子の呼び出しは外が実行、内が戻り値', () => {
    expect(calls('print(len(a))')).toEqual(['print=関数を実行', 'len=関数を実行し、戻り値を得る(int)'])
  })
  it('構文ではないので note の印を付ける（チップにしない）', () => {
    expect(scanChips('f()').filter(isCall).every((c) => c.note === true)).toBe(true)
    expect(scanChips('if x:\n    pass').some((c) => c.note !== undefined)).toBe(false)
  })
  it('def・メソッド・クラスは対象外', () => {
    expect(calls('def f():\n    pass')).toEqual([])
    expect(calls('s.upper()')).toEqual([])
    expect(calls('class A:\n    pass\nx = A()')).toEqual([])
  })
})

describe('演算子', () => {
  it('% は「割った余り」', () => {
    expect(labeled('x = a % 2')).toContain('%=割った余り')
  })
})

describe('オブジェクトの作成', () => {
  const marks = (source: string): string[] =>
    scanChips(source).filter((chip) => chip.note).map((chip) => `${chip.kind}:${chip.label}`)

  it.each([
    'class dog:\n    pass\np = dog()',
    'from turtle import Turtle\nt = Turtle()',
    't = turtle.Turtle()',
    'Turtle()',
  ])('%j は関数ではなくオブジェクトの作成', (source) => {
    expect(marks(source)).toEqual(['class:オブジェクトを作る'])
  })

  it('大文字で始まる def は関数のまま。全部大文字の名前も関数', () => {
    expect(marks('def Main():\n    pass\nMain()')).toEqual(['function:関数を実行'])
    expect(marks('MAX()')).toEqual(['function:関数を実行'])
  })
})
