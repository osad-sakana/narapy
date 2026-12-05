import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadAutoFormatOn, saveAutoFormatOn } from './autoFormatPreference'

function stubStorage(store: Record<string, string>): void {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v },
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('自動整形の設定', () => {
  it('何も保存されていなければオフ（勝手にコードを書き換えない）', () => {
    stubStorage({})
    expect(loadAutoFormatOn()).toBe(false)
  })

  it('保存した値を読み戻す', () => {
    stubStorage({})
    saveAutoFormatOn(true)
    expect(loadAutoFormatOn()).toBe(true)
    saveAutoFormatOn(false)
    expect(loadAutoFormatOn()).toBe(false)
  })

  it('storage が使えなくても落ちない', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('denied') },
    })
    expect(loadAutoFormatOn()).toBe(false)
    expect(() => saveAutoFormatOn(true)).not.toThrow()
  })
})
