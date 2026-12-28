import { describe, expect, it } from 'vitest'
import { parseTypeLabelsResult } from './result'
import { typeName } from './typeName'

describe('parseTypeLabelsResult', () => {
  const label = { line: 1, col: 1, endCol: 2, type: 'int' }

  it('形の違う項目と、CSS に入れられない型名は捨てる', () => {
    const labels = [label, { ...label, type: 'a"}' }, { ...label, endCol: 1 }, null]
    expect(parseTypeLabelsResult({ status: 'ok', labels })).toEqual({ status: 'ok', labels: [label], partial: false })
  })
  it('タプルの中身つきの型は通す', () => {
    const tuple = { ...label, type: 'tuple(int,str)' }
    expect(parseTypeLabelsResult({ status: 'ok', labels: [tuple] })).toMatchObject({ labels: [tuple] })
    expect(typeName('tuple(int,str,dict)')).toBe('タプル(整数, 文字列, dict)')
  })
  it('知らない形は null', () => {
    expect(parseTypeLabelsResult(null)).toBeNull()
    expect(parseTypeLabelsResult({ status: 'x' })).toBeNull()
  })
})

describe('typeName', () => {
  it('よく使う型は日本語、ほかはそのまま', () => {
    expect(['int', 'float', 'str', 'list', 'tuple', 'dict', 'constructor'].map(typeName))
      .toEqual(['整数', '小数', '文字列', 'リスト', 'タプル', 'dict', 'constructor'])
  })
})
