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
