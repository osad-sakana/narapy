import { describe, expect, it } from 'vitest'
import { RUN_MODES, loadRunMode, parseRunMode, saveRunMode } from './runMode'

function fakeStorage(initial: Record<string, string> = {}): Pick<Storage, 'getItem' | 'setItem'> & { data: Record<string, string> } {
  const data = { ...initial }
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => { data[k] = v },
  }
}

describe('parseRunMode', () => {
  it('trace だけ trace、それ以外は normal', () => {
    expect(parseRunMode('trace')).toBe('trace')
    expect(parseRunMode('normal')).toBe('normal')
    expect(parseRunMode(null)).toBe('normal')
    expect(parseRunMode('???')).toBe('normal')
  })
})

describe('loadRunMode / saveRunMode', () => {
  it('保存した種類を読み戻す', () => {
    const s = fakeStorage()
    saveRunMode('trace', s)
    expect(loadRunMode(s)).toBe('trace')
  })

  it('何も保存されていなければ normal', () => {
    expect(loadRunMode(fakeStorage())).toBe('normal')
  })

  it('storage が使えなくても落ちない', () => {
    const broken = {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('denied') },
    }
    expect(loadRunMode(broken)).toBe('normal')
    expect(() => saveRunMode('trace', broken)).not.toThrow()
  })
})

describe('RUN_MODES', () => {
  it('2 種類ともラベルと説明がある', () => {
    expect(RUN_MODES.normal.label).toBe('実行')
    expect(RUN_MODES.trace.label).toBe('ステップ実行')
    expect(RUN_MODES.trace.title).toContain('1行ずつ')
  })
})
