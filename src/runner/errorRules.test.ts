import { describe, expect, it } from 'vitest'
import { translatePythonError } from './errorTranslator'

// メッセージは Pyodide 0.27.0（Python 3.12.7）で実際に出したもの
const translate = (errorType: string, message: string) =>
  translatePythonError(message ? `${errorType}: ${message}` : errorType)!

describe('日本語訳: issue #130', () => {
  it.each([
    ['TypeError', 'list indices must be integers or slices, not str', '整数'],
    ['TypeError', 'tuple indices must be integers or slices, not float', '整数'],
    ['TypeError', "string indices must be integers, not 'str'", '整数'],
    ['TypeError', "unhashable type: 'list'", 'キー'],
    ['TypeError', "f() got an unexpected keyword argument 'b'", '「b」'],
    ['TypeError', "'sep_' is an invalid keyword argument for print()", '「sep_」'],
    ['TypeError', "f() got multiple values for argument 'a'", '2 回'],
    ['TypeError', 'f() takes from 1 to 2 positional arguments but 3 were given', '1〜2 個'],
    ['TypeError', "f() missing 1 required keyword-only argument: 'k'", "'k'"],
    ['TypeError', 'len() takes exactly one argument (2 given)', '1 個'],
    ['TypeError', 'int() takes at most 2 arguments (3 given)', '2 個まで'],
    ['TypeError', 'input expected at most 1 argument, got 2', '1 個まで'],
    ['TypeError', 'range expected at least 1 argument, got 0', '足りません'],
    ['TypeError', 'A() takes no arguments', '受け取りません'],
    ['IndexError', 'list assignment index out of range', '範囲外'],
    ['IndexError', 'pop index out of range', 'pop()'],
    ['IndexError', 'Cannot choose from an empty sequence', '空'],
    ['KeyError', "'pop from an empty set'", '空の集合'],
    ['KeyError', "'popitem(): dictionary is empty'", '空の辞書'],
    ['ValueError', 'max() iterable argument is empty', '空'],
    ['ValueError', 'min() iterable argument is empty', 'min()'],
    ['ZeroDivisionError', 'float modulo', '0 で'],
    ['ZeroDivisionError', 'float divmod()', '0 で'],
    ['ZeroDivisionError', '0.0 cannot be raised to a negative power', '0 で'],
    ['AssertionError', '', 'assert'],
    ['AssertionError', 'bad', 'bad'],
    ['SyntaxError', "cannot assign to literal here. Maybe you meant '==' instead of '='?", '数や文字列'],
    ['SyntaxError', "cannot assign to function call here. Maybe you meant '==' instead of '='?", '呼び出し'],
    ['SyntaxError', 'cannot assign to comparison', '比較'],
    ['SyntaxError', 'cannot assign to __debug__', '__debug__'],
    ['SyntaxError', "'function call' is an illegal expression for augmented assignment", '呼び出し'],
    ['SyntaxError', 'cannot delete literal', 'del'],
    ['SyntaxError', 'invalid decimal literal', '数字'],
    ['SyntaxError', "invalid digit '2' in binary literal", "'2'"],
    ['SyntaxError', 'leading zeros in decimal integer literals are not permitted; use an 0o prefix for octal integers', '0 で始まる'],
    ['SyntaxError', "closing parenthesis ']' does not match opening parenthesis '('", '種類'],
    ['SyntaxError', "closing parenthesis ')' does not match opening parenthesis '[' on line 1", '1行目'],
    ['SyntaxError', "'continue' not properly in loop", 'continue'],
  ])('%s: %s', (errorType, message, expected) => {
    const result = translate(errorType, message)
    expect(result.matched).toBe(true)
    expect(result.description).toContain(expected)
  })

  it('メソッドの引数の数は、self も数えることを伝える', () => {
    expect(translate('TypeError', 'A.m() takes 1 positional argument but 2 were given').hint).toContain('self')
    expect(translate('TypeError', 'outer.<locals>.inner() takes 1 positional argument but 2 were given').hint).not.toContain('self')
  })

  it('空の集合の KeyError には辞書の原因を出さない', () => {
    expect(translate('KeyError', "'pop from an empty set'").reason ?? '').not.toContain('辞書')
  })

  it("ループの外の continue に原因が付く", () => {
    expect(translate('SyntaxError', "'continue' not properly in loop").reason).toContain('ループ')
  })
})
