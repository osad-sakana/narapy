import { describe, expect, it } from 'vitest'
import { avoidLabelOverlap, placeTypeLabels } from './labelOverlap'
import { syntaxChips } from './scan'

function labels(source: string, fontSize: number): string[] {
  return avoidLabelOverlap(source, syntaxChips(source), fontSize)
    .filter((chip) => chip.label !== '')
    .map((chip) => chip.label)
}

describe('avoidLabelOverlap', () => {
  it('離れていれば、ラベルはそのまま', () => {
    expect(labels('if a:\n    pass', 13)).toEqual(['もし', '何もしない'])
  })

  it('ラベルが次のチップまで届いて重なるときは、あとのラベルを省く（チップは残す）', () => {
    const source = 'def f(self):\n    return self.hp'
    const result = avoidLabelOverlap(source, syntaxChips(source), 13).filter((chip) => chip.line === 2)
    expect(result.map((chip) => chip.label)).toEqual(['呼び出し元に返す', ''])
    expect(result).toHaveLength(2)
  })

  it('フォントが大きく、間が広がれば省かない', () => {
    expect(labels('def f(self):\n    return self.hp', 24)).toContain('自分自身')
  })

  it('行が変われば数え直す', () => {
    expect(labels('a == b\nc == d', 13)).toEqual(['等しい', '等しい'])
  })

  it('日本語（全角）の文字は 2 文字分の幅として数える', () => {
    // 全角の文字列が間にあって離れているので、省かない
    expect(labels('x = f"あいうえお" if a else b', 13)).toContain('でなければ')
  })

  it('チップの数・位置・種類は変えない', () => {
    const source = 'a = b == c != d'
    const before = syntaxChips(source)
    const after = avoidLabelOverlap(source, before, 13)
    expect(after.map(({ line, startColumn, endColumn, kind }) => [line, startColumn, endColumn, kind])).toEqual(
      before.map(({ line, startColumn, endColumn, kind }) => [line, startColumn, endColumn, kind]),
    )
  })
})

describe('placeTypeLabels', () => {
  const at = (col: number, label: string) => ({ line: 1, col, endCol: col + 1, label })
  const chip = (startColumn: number, label: string) =>
    ({ line: 1, startColumn, endColumn: startColumn + 1, kind: 'assign' as const, label })
  const raised = (source: string, chips: ReturnType<typeof chip>[], items: ReturnType<typeof at>[]) =>
    placeTypeLabels(source, chips, items, 14).map((l) => l.raised)

  it('重ならなければ下の段', () => {
    expect(raised('score = 80', [chip(7, '代入')], [at(1, '整数')])).toEqual([false])
  })
  it('構文のラベルに重なる型は、上の段', () => {
    expect(raised('s = "a"', [chip(3, '代入')], [at(1, '文字列')])).toEqual([true])
  })
  it('型どうしが重なれば、後ろ側が上の段。上の段も埋まっていれば省く', () => {
    expect(raised('a,b', [], [at(1, '文字列'), at(3, '文字列')])).toEqual([false, true])
    expect(raised('a,b', [chip(1, '代入')], [at(1, '文字列'), at(3, '文字列')])).toEqual([true])
  })
})
