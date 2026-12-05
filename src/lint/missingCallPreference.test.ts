import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadMissingCallOn, saveMissingCallOn } from './missingCallPreference'

function stub(store: Record<string, string>): void {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v },
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('() 付け忘れ警告の表示設定', () => {
  it('既定はオン', () => {
    stub({})
    expect(loadMissingCallOn()).toBe(true)
  })

  it('オフにした設定を読み戻す', () => {
    stub({})
    saveMissingCallOn(false)
    expect(loadMissingCallOn()).toBe(false)
    saveMissingCallOn(true)
    expect(loadMissingCallOn()).toBe(true)
  })

  it('storage が使えなくても落ちない', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('denied') },
    })
    expect(loadMissingCallOn()).toBe(true)
    expect(() => saveMissingCallOn(false)).not.toThrow()
  })
})
