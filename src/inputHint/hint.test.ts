import { describe, expect, it } from 'vitest'
import { inputHint } from './hint'

describe('inputHint', () => {
  it.each([
    ['def', 'スペースと、関数名'],
    ['def ', '関数名'],
    ['def greet', '関数名'],
    ['def greet ', '「(」で、引数を書き始める'],
    ['def greet(', '引数の名前。なければ「)」'],
    ['def greet(a, ', '次の引数の名前。なければ「)」'],
    ['def greet(a)', '戻り値の型があれば「-> 型」、なければ「:」'],
    ['def greet(a) -> ', '戻り値の型（int・str など）'],
    ['def greet(a) -> int', '戻り値の型（int・str など）'],
    ['def greet(a) -> int ', '「:」で、中身を書き始める'],
    ['    def greet(self', '引数の名前。なければ「)」'],
    ['class', 'スペースと、クラス名'],
    ['class Dog', 'クラス名'],
    ['class Dog ', '親クラスがあれば「(親)」、なければ「:」'],
    ['class Dog(', '親クラスの名前'],
    ['class Dog(Animal)', '「:」で、中身を書き始める'],
  ])('%s → %s', (line, hint) => {
    expect(inputHint(line)).toBe(hint)
  })

  it.each([
    ['if', 'スペースと、条件（True か False になる式）'],
    ['elif ', '条件（True か False になる式）'],
    ['while ', '条件（True か False になる式）'],
    ['if x > 3 ', '条件が終わったら「:」'],
    ['while running ', '条件が終わったら「:」'],
    ['else', '「:」で、中身を書き始める'],
  ])('%s → %s', (line, hint) => {
    expect(inputHint(line)).toBe(hint)
  })

  it('途中の条件には出さない', () => {
    expect(inputHint('if x ')).toBe('条件が終わったら「:」')
    expect(inputHint('if x and ')).toBeNull()
    expect(inputHint('if x > ')).toBeNull()
    expect(inputHint('if x == 3:')).toBeNull()
  })

  it.each([
    ['for', 'スペースと、変数名（1つずつ入る入れ物）'],
    ['for i', '変数名（1つずつ入る入れ物）'],
    ['for i ', '「in」'],
    ['for i in ', '繰り返す対象（range(5)・リストなど）'],
    ['for i in range(3) ', '「:」で、中身を書き始める'],
    ['for i in range(3):', null],
  ])('%s → %s', (line, hint) => {
    expect(inputHint(line)).toBe(hint)
  })

  it.each([
    ['return', 'スペースと、返す値'],
    ['    return ', '返す値'],
    ['import', 'スペースと、モジュール名（math など）'],
    ['import ', 'モジュール名（math など）'],
    ['from', 'スペースと、モジュール名（math など）'],
    ['from math ', '「import」と、使う名前'],
    ['from math import ', '使う名前（sqrt など）'],
    ['x =', 'スペースと、入れる値（右側を先に計算します）'],
    ['x = ', '入れる値（右側を先に計算します）'],
    ['self.count += ', '入れる値（右側を先に計算します）'],
    ['x == ', null],
    ['print(f"こんにちは、{', '文字の中に入れる式（例: {name}）'],
    ['    try', '「:」で、中身を書き始める'],
    ['except', '「:」か、スペースと、例外の型（ValueError など）'],
    ['with ', '開くもの（例: open("a.txt")）'],
  ])('%s → %s', (line, hint) => {
    expect(inputHint(line)).toBe(hint)
  })

  it('コメントや普通の式には出さない', () => {
    expect(inputHint('# def greet')).toBeNull()
    expect(inputHint('print(')).toBeNull()
    expect(inputHint('')).toBeNull()
    expect(inputHint('definition = ')).toBe('入れる値（右側を先に計算します）')
  })

  describe('レビュー指摘の回帰', () => {
    it('長い行は案内しない（固まらない）', () => {
      const started = performance.now()
      expect(inputHint('if ' + ' '.repeat(40000) + 'x')).toBeNull()
      expect(inputHint('f"' + '{a'.repeat(20000) + '}')).toBeNull()
      for (const worst of ['if' + ' '.repeat(297) + 'x', 'for i in' + ' '.repeat(291) + 'x', 'f"' + '{a'.repeat(149)]) inputHint(worst)
      expect(performance.now() - started).toBeLessThan(100)
    })

    it('f文字列：コメント内・{{ には出さず、大文字や rf も扱う', () => {
      expect(inputHint('# f"{x')).toBeNull()
      expect(inputHint('f"{{')).toBeNull()
      expect(inputHint('F"{x')).toBe('文字の中に入れる式（例: {name}）')
      expect(inputHint('rf"{x')).toBe('文字の中に入れる式（例: {name}）')
    })

    it('f文字列：文字列の中の # は読み飛ばす', () => {
      expect(inputHint('f"#{')).toBe('文字の中に入れる式（例: {name}）')
      expect(inputHint('x = "#" + f"{')).toBe('文字の中に入れる式（例: {name}）')
      expect(inputHint('x = 1 # f"{')).toBeNull()
      expect(inputHint("x = 'f' + \"{")).toBeNull()
    })

    it('条件の後ろのコメントや、変数名の in には出さない', () => {
      expect(inputHint('if x # c ')).toBeNull()
      expect(inputHint('for i, in ')).toBeNull()
    })

    it('空白を打つ前は、まず「スペース」と案内する', () => {
      expect(inputHint('with')).toBe('スペースと、開くもの（例: open("a.txt")）')
      expect(inputHint('for i in')).toBe('スペースと、繰り返す対象（range(5)・リストなど）')
      expect(inputHint('from math import')).toBe('スペースと、使う名前（sqrt など）')
      expect(inputHint('def f(a) ->')).toBe('スペースと、戻り値の型（int・str など）')
      expect(inputHint('x: int =')).toBe('スペースと、入れる値（右側を先に計算します）')
      expect(inputHint('x ==')).toBeNull()
    })

    it('全角スペースは空白として扱わない', () => {
      expect(inputHint('def　')).toBeNull()
      expect(inputHint('if　x ')).toBeNull()
    })

    it('for は複数の変数も扱う', () => {
      expect(inputHint('for i, ')).toBe('変数名（1つずつ入る入れ物）')
      expect(inputHint('for i, x ')).toBe('「in」')
      expect(inputHint('for i, x in ')).toBe('繰り返す対象（range(5)・リストなど）')
      expect(inputHint('for i, x in enumerate(a) ')).toBe('「:」で、中身を書き始める')
    })

    it('予約語で始まるだけの名前には出さない', () => {
      for (const line of ['default', 'format ', 'classic ', 'iffy ', 'returned ']) {
        expect(inputHint(line)).toBeNull()
      }
    })

    it('型・as・finally・複数の親クラス', () => {
      expect(inputHint('def f(a: ')).toBe('型（省けます。int・str など）')
      expect(inputHint('except ValueError ')).toBe('「as 名前」か「:」')
      expect(inputHint('finally')).toBe('「:」で、中身を書き始める')
      expect(inputHint('class A(B, ')).toBe('親クラスの名前')
    })
  })
})
