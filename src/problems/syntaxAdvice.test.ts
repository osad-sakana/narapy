import { describe, expect, it } from 'vitest'
import { caseOnlyAdvice, syntaxAdvice } from './syntaxAdvice'

const advise = (msg: string, source: string, line = 1, errorType = 'SyntaxError', column?: number) =>
  syntaxAdvice({ errorType, msg, line, lines: source.split('\n'), column })

describe('大文字・小文字だけの違い', () => {
  it('違いを示す', () => {
    expect(caseOnlyAdvice('Len', 'len')).toEqual({
      description: '「Len」は、大文字と小文字が違います。',
      reason: 'Python は大文字と小文字を別の文字として区別します。',
      hint: '「len」と書きます（L → l）。',
    })
    expect(caseOnlyAdvice('PRINT', 'print')?.hint).toContain('P → p、R → r')
  })

  it.each([['pritn', 'print'], ['len', 'len'], ['len', undefined]])('違うだけではない: %s / %s', (name, other) => {
    expect(caseOnlyAdvice(name, other)).toBeNull()
  })

  it.each([
    ['For i in range(3):', 'For', 'for'],
    ['    If x:', 'If', 'if'],
    ['Def f():', 'Def', 'def'],
    ['Class A:', 'Class', 'class'],
    ['Else:', 'Else', 'else'],
  ])('文の始めの予約語: %s', (source, written, keyword) => {
    expect(advise('invalid syntax', source)?.description).toBe(`「${written}」は、大文字と小文字が違います。`)
    expect(advise('invalid syntax', source)?.hint).toContain(`「${keyword}」`)
  })

  it.each(['For(x)', 'x = If', 'Format x'])('予約語の誤りではない: %s', source => {
    expect(advise('invalid syntax', source)).toBeNull()
  })
})

describe('コロン忘れ', () => {
  const colon = (source: string, column?: number, line = 1) => advise("expected ':'", source, line, 'SyntaxError', column)

  it('どの文かを名指しして、直した行を見せる', () => {
    const a = colon('for i in range(3)', 17)
    expect(a?.description).toBe('「for」の行の最後に「:」がありません。')
    expect(a?.fix).toEqual({ text: 'for i in range(3):', start: 17, end: 18 })
  })

  it('コメントがあれば、その前に足す', () => {
    expect(colon('    while True  # ずっと', 16)?.fix?.text).toBe('    while True:  # ずっと')
  })

  it.each(['class A', 'def f()', 'else', 'try'])('%s', source => {
    expect(colon(source, source.length)?.fix?.text).toBe(`${source}:`)
  })

  it('複数行の条件は、文を名指ししないが直した行は見せる', () => {
    const a = colon('    2)', 6)
    expect(a?.description).toBe('行の最後に「:」がありません。')
    expect(a?.fix?.text).toBe('    2):')
  })

  it('else if は elif を案内し、: を足す形は見せない', () => {
    const a = colon('else if x:', 5)
    expect(a?.hint).toContain('elif')
    expect(a?.fix).toBeUndefined()
  })

  it('エラーの位置が行の途中なら、「最後に」とは言わない', () => {
    const a = colon('def f() return 1', 8)
    expect(a?.fix).toBeUndefined()
    expect(a?.description).toBe('「:」が足りない場所があります。')
    expect(a?.hint).toBe('波線の位置の前に「:」が必要です。')
    expect(colon('else print(1)', 5)?.description).toBe('「:」が足りない場所があります。')
  })

  it('else に条件を書いたら elif を案内する', () => {
    const a = colon('else x > 5:', 5)
    expect(a?.description).toBe('「else」には条件を書けません。')
    expect(a?.hint).toContain('elif')
    expect(a?.fix).toBeUndefined()
  })

  it.each([
    ['if name == "taro"', 'if name == "taro":'],
    ['if x == "#"  # c', 'if x == "#":  # c'],
    ["while s != ''", "while s != '':"],
  ])('行末が文字列: %s', (source, fixed) => {
    const end = fixed.lastIndexOf(':')
    expect(colon(source, end)?.fix?.text).toBe(fixed)
    expect(colon(source)?.fix?.text).toBe(fixed)
  })
})

describe('インデント', () => {
  const indent = (msg: string, source: string, line: number, errorType = 'IndentationError') => advise(msg, source, line, errorType)

  it('中身の字下げ忘れは、個数と相手の行を示す', () => {
    const a = indent("expected an indented block after 'for' statement on line 1", 'for i in range(3):\nprint(i)', 2)
    expect(a).toMatchObject({ reference: 1, showIndent: true })
    expect(a?.hint).toBe('2行目の字下げは 0 個です。1行目の中身にするには 4 個にします。')
  })

  it('中身の行がまだ無い', () => {
    const a = indent("expected an indented block after function definition on line 1", 'def f():', 1)
    expect(a?.hint).toBe('1行目の次の行に、字下げを 4 個入れて中身を書きます。')
  })

  it('コメントだけの行は、中身として数えない', () => {
    const a = indent("expected an indented block after function definition on line 1", 'def f():\n    # TODO', 2)
    expect(a?.hint).toBe('1行目の次の行に、字下げを 4 個入れて中身を書きます。')
  })

  it('複数行の文や文字列の途中の行は、そろえる相手にしない', () => {
    expect(indent('unexpected indent', 'print("a",\n      "b")\n    x = 1', 3)?.reference).toBe(1)
    expect(indent('unexpected indent', 's = """\n      abc\n"""\n    x = 1', 4)?.reference).toBe(1)
  })

  it('余分な字下げは、直前の行にそろえる', () => {
    const a = indent('unexpected indent', 'x = 1\n\n    y = 2', 3)
    expect(a).toMatchObject({ reference: 1 })
    expect(a?.hint).toBe('3行目の字下げは 4 個です。1行目にそろえて 0 個にします。')
  })

  it('どこにもそろわない字下げは、選べる深さを並べる', () => {
    const a = indent('unindent does not match any outer indentation level', 'if 1:\n        a = 1\n    b = 2', 3)
    expect(a?.hint).toBe('3行目の字下げは 4 個です。そろえられるのは、1行目と同じ 0 個（外側）か、2行目と同じ 8 個（内側）です。')
    expect(a).toMatchObject({ reference: 1, showIndent: true })
  })

  it('タブが混ざるときは個数を数えない', () => {
    const a = indent('inconsistent use of tabs and spaces in indentation', 'if 1:\n  a\n\tb', 3, 'TabError')
    expect(a?.showIndent).toBe(true)
    expect(a?.hint).toContain('→')
  })
})
