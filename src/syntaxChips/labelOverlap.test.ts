import { describe, expect, it } from 'vitest'
import { layoutChipLabels, placeTypeLabels } from './labelOverlap'
import { syntaxChips } from './scan'

function labels(source: string, fontSize: number): string[] {
  return layoutChipLabels(source, syntaxChips(source), fontSize)
    .filter((chip) => chip.label !== '')
    .map((chip) => chip.label)
}

describe('layoutChipLabels', () => {
  it('離れていれば、ラベルはそのまま', () => {
    expect(labels('if a:\n    pass', 13)).toEqual(['もし', '何もしない'])
  })

  it('ラベルが次のチップまで届いて重なるときは、あとのラベルを上の段に出す', () => {
    const source = 'def f(self):\n    return self.hp'
    const result = layoutChipLabels(source, syntaxChips(source), 13).filter((chip) => chip.line === 2)
    expect(result.map((chip) => [chip.label, chip.tier])).toEqual([['呼び出し元に返す', 0], ['自分自身', 1]])
    expect(result).toHaveLength(2)
  })

  it('フォントが大きく、間が広がれば下の段のまま', () => {
    const source = 'def f(self):\n    return self.hp'
    expect(layoutChipLabels(source, syntaxChips(source), 24).every((chip) => chip.tier === 0)).toBe(true)
  })

  it('行が変われば数え直す', () => {
    expect(labels('a == b\nc == d', 13)).toEqual(['等しい', '等しい'])
  })

  it('日本語（全角）の文字は 2 文字分の幅として数える', () => {
    // 全角の文字列が間にあって離れているので、ラベルは残る
    expect(labels('x = f"あいうえお" if a else b', 13)).toContain('でなければ')
  })

  it('チップの数・位置・種類は変えない', () => {
    const source = 'a = b == c != d'
    const before = syntaxChips(source)
    const after = layoutChipLabels(source, before, 13)
    expect(after.map(({ line, startColumn, endColumn, kind }) => [line, startColumn, endColumn, kind])).toEqual(
      before.map(({ line, startColumn, endColumn, kind }) => [line, startColumn, endColumn, kind]),
    )
  })
})

describe('placeTypeLabels', () => {
  const at = (col: number, label: string) => ({ line: 1, col, endCol: col + 1, label })
  const chip = (startColumn: number, label: string, tier = 0) =>
    ({ line: 1, startColumn, endColumn: startColumn + 1, kind: 'assign' as const, label, tier })
  const tiers = (source: string, chips: ReturnType<typeof chip>[], items: ReturnType<typeof at>[]) =>
    placeTypeLabels(source, chips, items, 14).map((l) => l.tier)

  it('重ならなければ下の段', () => {
    expect(tiers('score = 80', [chip(7, '代入')], [at(1, '整数')])).toEqual([0])
  })
  it('構文のラベルに重なる型は、上の段', () => {
    expect(tiers('s = "a"', [chip(3, '代入')], [at(1, '文字列')])).toEqual([1])
  })
  it('型どうしが重なれば後ろ側が上の段。下の段が埋まっていれば、さらに上', () => {
    expect(tiers('a,b', [], [at(1, '文字列'), at(3, '文字列')])).toEqual([0, 1])
    expect(tiers('a,b', [chip(1, '代入')], [at(1, '文字列'), at(3, '文字列')])).toEqual([1, 2])
  })
})
