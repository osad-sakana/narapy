import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadHighlightOn, saveHighlightOn } from './preferences'
import { highlightLayout, LINE_HEIGHT_RATIO } from './layout'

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

describe('構文ハイライトの設定', () => {
  beforeEach(() => vi.stubGlobal('localStorage', createLocalStorageStub()))
  afterEach(() => vi.unstubAllGlobals())

  it('未設定ならオン', () => {
    expect(loadHighlightOn()).toBe(true)
  })
  it('オフにした状態を覚える', () => {
    saveHighlightOn(false)
    expect(loadHighlightOn()).toBe(false)
    saveHighlightOn(true)
    expect(loadHighlightOn()).toBe(true)
  })
  it('localStorage が使えなくても、例外を出さずオンにする', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('denied') },
    })
    expect(loadHighlightOn()).toBe(true)
    expect(() => saveHighlightOn(false)).not.toThrow()
  })
})

describe('highlightLayout', () => {
  it('オンのときは、ラベルを置く余白のために行を高くする（フォントサイズに追従）', () => {
    expect(highlightLayout(true, 13)).toEqual({ lineHeight: Math.round(13 * LINE_HEIGHT_RATIO), padding: { top: 8 } })
    expect(highlightLayout(true, 20).lineHeight).toBe(Math.round(20 * LINE_HEIGHT_RATIO))
  })
  it('オフに戻すと元（自動の行の高さ・余白なし）に戻る', () => {
    expect(highlightLayout(false, 13)).toEqual({ lineHeight: 0, padding: { top: 0 } })
  })
})
