/** ラベルをチップの真上に置くための余白。行の高さをフォントサイズの約 2.4 倍にする */
export const LINE_HEIGHT_RATIO = 2.4
const TOP_PADDING = 8
// ラベルを 1 段積むごとに行に足す高さ。文字は行の中央に置かれるので、半分が上の余白になる
const TIER_LINE_EXTRA_PX = 20

export interface HighlightLayout {
  readonly lineHeight: number
  readonly padding: { readonly top: number }
}

/** ハイライト中だけ行を高くする。lineHeight 0 は Monaco の自動（フォントサイズに合わせた高さ） */
export function highlightLayout(on: boolean, fontSize: number): HighlightLayout {
  return on
    ? { lineHeight: Math.round(fontSize * LINE_HEIGHT_RATIO), padding: { top: TOP_PADDING } }
    : { lineHeight: 0, padding: { top: 0 } }
}

/** 上の段を使う行と、その行の高さ */
export function tallLines(
  labels: readonly { readonly line: number; readonly tier: number }[],
  fontSize: number,
): Array<{ readonly line: number; readonly lineHeight: number }> {
  const tiers = new Map<number, number>()
  for (const { line, tier } of labels) {
    if (tier > 0) tiers.set(line, Math.max(tier, tiers.get(line) ?? 0))
  }
  const base = highlightLayout(true, fontSize).lineHeight
  return [...tiers].map(([line, tier]) => ({ line, lineHeight: base + tier * TIER_LINE_EXTRA_PX }))
}
