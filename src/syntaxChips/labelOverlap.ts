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
