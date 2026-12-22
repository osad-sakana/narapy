import { describe, expect, it } from 'vitest'
import { sanitizeSharedName } from './sharedName'
import { buildShareHash } from '../makeUrl/shareHash'

describe('sanitizeSharedName', () => {
  it('未指定・空・空白だけなら undefined（従来どおりの既定名になる）', () => {
    expect(sanitizeSharedName(undefined)).toBeUndefined()
    expect(sanitizeSharedName('')).toBeUndefined()
    expect(sanitizeSharedName('   ')).toBeUndefined()
  })
  it('前後の空白を取り、日本語もそのまま使える', () => {
    expect(sanitizeSharedName('  第1回 課題  ')).toBe('第1回 課題')
  })
  it('制御文字・改行・双方向制御文字を取り除く', () => {
    expect(sanitizeSharedName('a\nb\u0000c\u202Ed')).toBe('abcd')
  })
  it('制御文字だけなら undefined', () => {
    expect(sanitizeSharedName('\n\t\u200F')).toBeUndefined()
  })
  it('50文字（コードポイント）に切り詰める', () => {
    expect(Array.from(sanitizeSharedName('あ'.repeat(80))!)).toHaveLength(50)
    expect(Array.from(sanitizeSharedName('😀'.repeat(80))!)).toHaveLength(50)
  })
  it('HTMLっぽい文字列も文字列のまま返す（画面側は textContent で扱う）', () => {
    expect(sanitizeSharedName('<img src=x onerror=alert(1)>')).toBe('<img src=x onerror=alert(1)>')
  })
})

describe('buildShareHash', () => {
  it('名前なしなら従来と同じ形', () => {
    expect(buildShareHash('code', 'abc', '')).toBe('code=abc')
    expect(buildShareHash('project', 'xyz', '  ')).toBe('project=xyz')
  })
  it('名前があれば &name= を URL エンコードして付ける', () => {
    expect(buildShareHash('code', 'abc', '課題 1&2')).toBe(`code=abc&name=${encodeURIComponent('課題 1&2')}`)
  })
})
