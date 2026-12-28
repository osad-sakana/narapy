import type { Chip } from './labels'

/**
 * ラベルは、語の真上に 9px の文字で出す。語より長いラベルは隣の上まで届くので、
 * 重なると見積もった場合は、空いている一番下の段に出す（tier 0 が語のすぐ上）。
 * 幅は等幅フォントの文字幅（フォントサイズの約 0.6 倍、全角は 2 倍）で見積もる。
 */
const LABEL_FONT_PX = 9
const MONO_ADVANCE = 0.6
const GAP_PX = 2

function isWide(codePoint: number): boolean {
  return codePoint >= 0x3000 || (codePoint >= 0x1100 && codePoint <= 0x115f)
}

function codeWidth(text: string, fontSize: number): number {
  let width = 0
  for (const char of text) width += (isWide(char.codePointAt(0) ?? 0) ? 2 : 1) * MONO_ADVANCE * fontSize
  return width
}

function labelWidth(label: string): number {
  let width = 0
  for (const char of label) width += isWide(char.codePointAt(0) ?? 0) ? LABEL_FONT_PX : LABEL_FONT_PX * 0.55
  return width
}

// 段は 0〜MAX_TIER。これでも重なるラベルは省く（style.css の .narapy-tier-* と同じ数）
export const MAX_TIER = 3

interface Span {
  readonly left: number
  readonly right: number
}

/** 行ごと・段ごとに、使った横幅を覚える。呼ぶたびに空いている一番下の段を返す（なければ undefined） */
function createTiers(): (line: number, span: Span) => number | undefined {
  const lines = new Map<number, Span[][]>()
  return (line, span) => {
    const tiers = lines.get(line) ?? Array.from({ length: MAX_TIER + 1 }, (): Span[] => [])
    lines.set(line, tiers)
    const tier = tiers.findIndex((taken) =>
      taken.every((other) => span.left >= other.right + GAP_PX || other.left >= span.right + GAP_PX))
    if (tier < 0) return undefined
    tiers[tier].push(span)
    return tier
  }
}

function createColumnX(source: string, fontSize: number): (line: number, col: number) => number {
  const lines = source.split('\n')
  return (line, col) => codeWidth((lines[line - 1] ?? '').slice(0, col - 1), fontSize)
}

export type TieredChip = Chip & { readonly tier: number }

/** 構文のラベルの段を決める。chips は行・列の順に並んでいること */
export function layoutChipLabels(source: string, chips: readonly Chip[], fontSize: number): TieredChip[] {
  const xOf = createColumnX(source, fontSize)
  const place = createTiers()
  return chips.map((chip) => {
    if (chip.label === '') return { ...chip, tier: 0 }
    const left = xOf(chip.line, chip.startColumn)
    const tier = place(chip.line, { left, right: left + labelWidth(chip.label) })
    return tier === undefined ? { ...chip, label: '', tier: 0 } : { ...chip, tier }
  })
}

interface TypeItem {
  readonly line: number
  readonly col: number
  readonly endCol: number
  readonly label: string
}

/**
 * 変数の型のラベルは、変数の中央の上に出す。構文のラベル（layoutChipLabels を通したもの）を
 * 先に置き、重なる型は上の段に出す。items は行・列の順に並んでいること
 */
export function placeTypeLabels<T extends TypeItem>(
  source: string,
  chips: readonly TieredChip[],
  items: readonly T[],
  fontSize: number,
): Array<T & { readonly atStart: boolean; readonly tier: number }> {
  const xOf = createColumnX(source, fontSize)
  const place = createTiers()
  // 構文のラベルは段が決まっているので、左から順に置けば同じ段に入る
  for (const chip of chips) {
    if (chip.label === '') continue
    const left = xOf(chip.line, chip.startColumn)
    place(chip.line, { left, right: left + labelWidth(chip.label) })
  }
  return items.flatMap((item) => {
    const center = (xOf(item.line, item.col) + xOf(item.line, item.endCol)) / 2
    const width = labelWidth(item.label)
    // 中央に置くと行頭より左にはみ出すと、Monaco に切り取られるので、左端をそろえる
    const atStart = center - width / 2 < 0
    const left = atStart ? 0 : center - width / 2
    const tier = place(item.line, { left, right: left + width })
    return tier === undefined ? [] : [{ ...item, atStart, tier }]
  })
}
