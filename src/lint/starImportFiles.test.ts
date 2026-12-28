import { describe, expect, it, vi } from 'vitest'
import { filesForDiagnose } from './starImportFiles'

const files = [{ kind: 'text' as const, path: 'settings.py', data: 'MAX = 1' }]

describe('検査に添えるファイル', () => {
  it.each(['from settings import *', 'from settings import (*)', 'from settings import \\\n    *'])(
    '規則がオンで import * があれば渡す: %j',
    code => {
      expect(filesForDiagnose(code, true, () => files)).toEqual(files)
    },
  )

  it.each(['import math', 'def f(): global x', 'def f():\n    pass'])('import や global や def があれば渡す: %j', code => {
    expect(filesForDiagnose(code, true, () => files)).toEqual(files)
  })

  it.each([
    ['規則がオフ', 'from settings import *', false],
    ['import * が無い', 'x = 2 * 3', true],
  ])('%s なら集めもしない', (_label, code, rulesOn) => {
    const get = vi.fn(() => files)
    expect(filesForDiagnose(code, rulesOn, get)).toBeUndefined()
    expect(get).not.toHaveBeenCalled()
  })
})
