import { describe, expect, it } from 'vitest'
import { reasonLabel } from './problemView'

describe('説明欄の見出し', () => {
  it.each(['Narapy規則違反', 'Narapy規則提案'] as const)('%s は、約束の理由なので「理由」', badge => {
    expect(reasonLabel(badge)).toBe('理由')
  })

  it.each(['エラー', '警告'] as const)('%s は「原因」', badge => {
    expect(reasonLabel(badge)).toBe('原因')
  })
})
