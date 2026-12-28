import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadRulesOn, saveRulesOn } from './preference'

const stubStorage = (saved: Record<string, string> = {}): void => {
  let store = { ...saved }
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store = { ...store, [key]: value } },
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('Narapy 規則の設定', () => {
  it('何も保存していなければ有効', () => {
    stubStorage()
    expect(loadRulesOn()).toBe(true)
  })

  it.each([false, true])('切り替えた値（%s）を覚える', on => {
    stubStorage()
    saveRulesOn(on)
    expect(loadRulesOn()).toBe(on)
  })

  it('保存を読めない環境でも有効', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied') } })
    expect(loadRulesOn()).toBe(true)
  })
})
