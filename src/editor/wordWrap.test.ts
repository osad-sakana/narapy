import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadWordWrapOn, saveWordWrapOn, wordWrapOption } from './wordWrap'

function createLocalStorageStub(): Storage {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => { map.set(key, value) },
    removeItem: (key: string) => { map.delete(key) },
    clear: () => { map.clear() },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    get length() { return map.size },
  }
}

describe('行の折り返しの設定', () => {
  beforeEach(() => vi.stubGlobal('localStorage', createLocalStorageStub()))
  afterEach(() => vi.unstubAllGlobals())

  it('未設定ならオフ', () => {
    expect(loadWordWrapOn()).toBe(false)
  })
  it('オンにした状態を覚える', () => {
    saveWordWrapOn(true)
    expect(loadWordWrapOn()).toBe(true)
    saveWordWrapOn(false)
    expect(loadWordWrapOn()).toBe(false)
  })
  it('localStorage が使えなくても、例外を出さずオフにする', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('denied') },
    })
    expect(loadWordWrapOn()).toBe(false)
    expect(() => saveWordWrapOn(true)).not.toThrow()
  })
})

describe('wordWrapOption', () => {
  it('Monaco の wordWrap の値に変換する', () => {
    expect(wordWrapOption(true)).toBe('on')
    expect(wordWrapOption(false)).toBe('off')
  })
})
