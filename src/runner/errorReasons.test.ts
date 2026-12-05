import { describe, expect, it } from 'vitest'
import { findErrorReason } from './errorReasons'

describe('findErrorReason', () => {
  it.each([
    ['SyntaxError', "expected ':'", 'コロン'],
    ['SyntaxError', "'(' was never closed", '括弧'],
    ['SyntaxError', 'unterminated string literal (detected at line 1)', '引用符'],
    ["SyntaxError", "invalid syntax. Maybe you meant '==' or ':=' instead of '='?", '代入'],
    ['IndentationError', 'unexpected indent', '字下げ'],
    ['IndentationError', "expected an indented block after 'if' statement on line 1", 'ブロック'],
    ['NameError', "name 'x' is not defined", '定義'],
    ['ZeroDivisionError', 'division by zero', '0'],
    ['IndexError', 'list index out of range', '番号'],
  ])('%s: %s → 原因を返す', (type, message, word) => {
    expect(findErrorReason(type, message)).toContain(word)
  })

  it('未知のメッセージ・種類は null', () => {
    expect(findErrorReason('SyntaxError', 'brand new')).toBeNull()
    expect(findErrorReason('FooError', 'x')).toBeNull()
  })
})
