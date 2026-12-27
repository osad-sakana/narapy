import type { Chip } from './labels'

/**
 * ラベルは、チップの真上に 9px の文字で出す。チップより長いラベルは右の語の上まで届き、
 * 隣のラベルと重なって読めなくなる。そこで、重なると見積もった場合は、あとのラベルを省く
 * （チップの色は残す）。幅は等幅フォントの文字幅（フォントサイズの約 0.6 倍、全角は 2 倍）で見積もる。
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

/** 行ごと・左から順に、ラベルが前のラベルの右端に重なるなら省く。chips は行・列の順に並んでいること */
export function avoidLabelOverlap(source: string, chips: readonly Chip[], fontSize: number): Chip[] {
  const lines = source.split('\n')
  let currentLine = -1
  let lastEnd = Number.NEGATIVE_INFINITY
  return chips.map((chip) => {
    if (chip.line !== currentLine) {
      currentLine = chip.line
      lastEnd = Number.NEGATIVE_INFINITY
    }
    if (chip.label === '') return chip
    const left = codeWidth((lines[chip.line - 1] ?? '').slice(0, chip.startColumn - 1), fontSize)
    if (left < lastEnd + GAP_PX) return { ...chip, label: '' }
    lastEnd = left + labelWidth(chip.label)
    return chip
  })
}

interface Span {
  readonly line: number
  readonly left: number
  readonly right: number
}

function overlaps(a: Span, b: Span): boolean {
  return a.line === b.line && a.left < b.right + GAP_PX && b.left < a.right + GAP_PX
}

interface Placed {
  readonly line: number
  readonly col: number
}

/**
 * 変数の型のラベルは、変数の中央の上に出す。チップのラベル（avoidLabelOverlap を通したもの）か、
 * 左の型のラベルに重なるものは、一段上に出す（raised）。上の段でも重なるものは省く。
 * items は行・列の順に並んでいること
 */
export function placeTypeLabels<T extends Placed & { readonly endCol: number; readonly label: string }>(
  source: string,
  chips: readonly Chip[],
  items: readonly T[],
  fontSize: number,
): Array<T & { readonly atStart: boolean; readonly raised: boolean }> {
  const lines = source.split('\n')
  const xOf = (line: number, col: number): number => codeWidth((lines[line - 1] ?? '').slice(0, col - 1), fontSize)
  const lower: Span[] = chips
    .filter((chip) => chip.label !== '')
    .map((chip) => {
      const left = xOf(chip.line, chip.startColumn)
      return { line: chip.line, left, right: left + labelWidth(chip.label) }
    })
  const upper: Span[] = []
  return items.flatMap((item) => {
    const center = (xOf(item.line, item.col) + xOf(item.line, item.endCol)) / 2
    const width = labelWidth(item.label)
    // 中央に置くと行頭より左にはみ出すと、Monaco に切り取られるので、左端をそろえる
    const atStart = center - width / 2 < 0
    const left = atStart ? 0 : center - width / 2
    const span = { line: item.line, left, right: left + width }
    const tier = [lower, upper].find((taken) => !taken.some((other) => overlaps(other, span)))
    if (!tier) return []
    tier.push(span)
    return [{ ...item, atStart, raised: tier === upper }]
  })
}
