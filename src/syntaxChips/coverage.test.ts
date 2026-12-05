import { describe, expect, it } from 'vitest'
import { EXCLUDED_SYMBOLS, KEYWORD_COVERAGE } from './coverage'
import { CHIP_LABELS, callValueMark } from './labels'
import { syntaxChips } from './scan'

// Python 3.12（Pyodide 0.27）の keyword.kwlist / keyword.softkwlist。
// 再生成: uv run --python 3.12 python -I -c "import keyword; print(keyword.kwlist, keyword.softkwlist)"
const PY312_KWLIST = [
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif',
  'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or',
  'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
]
const PY312_SOFT = ['_', 'case', 'match', 'type']

describe('予約語の網羅', () => {
  it.each([...PY312_KWLIST, ...PY312_SOFT])('%s は、対象か対象外のどちらかに入っている', (word) => {
    expect(Object.hasOwn(KEYWORD_COVERAGE, word)).toBe(true)
  })

  it('一覧にない語は載せていない（Python から消えた語を残さない）', () => {
    const known = new Set([...PY312_KWLIST, ...PY312_SOFT])
    expect(Object.keys(KEYWORD_COVERAGE).filter((word) => !known.has(word))).toEqual([])
  })

  it('対象外には理由がある', () => {
    for (const entry of Object.values(KEYWORD_COVERAGE)) {
      if (entry.mode === 'excluded') expect(entry.reason.length).toBeGreaterThan(0)
    }
    for (const reason of Object.values(EXCLUDED_SYMBOLS)) expect(reason.length).toBeGreaterThan(0)
  })

  const chipped = Object.entries(KEYWORD_COVERAGE).flatMap(([word, entry]) => (entry.mode === 'chip' ? [[word, entry.sample] as const] : []))
  it.each(chipped)('%s は、サンプルでチップになる', (word, sample) => {
    const lines = sample.split('\n')
    const texts = syntaxChips(sample).map((chip) => lines[chip.line - 1].slice(chip.startColumn - 1, chip.endColumn - 1))
    expect(texts.some((text) => text.split(' ').includes(word))).toBe(true)
  })

  it('対象外の語は、チップにならない', () => {
    for (const [word, entry] of Object.entries(KEYWORD_COVERAGE)) {
      if (entry.mode !== 'excluded') continue
      expect(syntaxChips(`x = ${word}`).filter((chip) => chip.label !== '' && chip.kind !== 'assign')).toEqual([])
    }
  })
})

describe('ラベル', () => {
  it('どれも短い（隣のラベルと重ならないよう 10 文字まで。関数の呼び出しの注記は例外）', () => {
    for (const label of CHIP_LABELS.filter((l) => l !== callValueMark(null).label)) expect([...label].length).toBeLessThanOrEqual(10)
  })
})
