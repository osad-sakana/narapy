import { describe, expect, it } from 'vitest'
import { runtimeAdvice } from './runtimeAdvice'

const traceback = (source: string, error: string): string =>
  `Traceback (most recent call last):\n  File "<exec>", line 1\n    ${source}\n    ^^^\n${error}`

describe('実行時エラーの説明の差し替え', () => {
  it.each([
    ['NameError', "name 'Len' is not defined. Did you mean: 'len'?", '「Len」は、大文字と小文字が違います。'],
    ['AttributeError', "'str' object has no attribute 'Upper'. Did you mean: 'upper'?", '「Upper」は、大文字と小文字が違います。'],
  ])('%s の大文字小文字', (errorType, rawMessage, description) => {
    expect(runtimeAdvice({ errorType, rawMessage, line: 1, raw: '' }, ['x'])?.description).toBe(description)
  })

  it('構文エラーは、エラーの行が実行したコードと同じときだけ', () => {
    const block = { errorType: 'SyntaxError', rawMessage: 'invalid syntax', line: 1, raw: traceback('For i in x:', 'SyntaxError: invalid syntax') }
    expect(runtimeAdvice(block, ['For i in x:'])?.description).toContain('大文字と小文字')
    expect(runtimeAdvice(block, ['import other'])).toBeNull()
  })

  it('当てはまらなければ null', () => {
    expect(runtimeAdvice({ errorType: 'NameError', rawMessage: "name 'x' is not defined", line: 1, raw: '' }, ['x'])).toBeNull()
  })
})
