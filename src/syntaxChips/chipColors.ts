import type { StatementType } from '../indentViz/parse'
import { TYPE_COLORS } from '../indentViz/style'
import type { Palette } from '../theme/palette'
import type { ChipKind } from './labels'

/**
 * 種類ごとの色の作り方。文の種類の色は、インデント構造パネルの TYPE_COLORS と同じ（構造と文字の色が揃う）。
 * 文字・ラベルは、この色に本文の色（--color-ink）を混ぜて作るので、ライトにもダークにも合う。
 * [色] はそのままの色（hex かテーマのトークン）、[a, 割合, b] は a を割合%、b を残りで混ぜた色。
 * コントラスト（文字とチップ 4.5 以上）は chipColors.test.ts が、両テーマの hex で確かめる。
 */
export type ColorSource = keyof Palette | `#${string}`
export type ChipRecipe = readonly [ColorSource] | readonly [ColorSource, number, ColorSource]

function panel(type: StatementType): ColorSource {
  const color = TYPE_COLORS[type]
  if (!color.startsWith('#')) throw new Error(`TYPE_COLORS.${type} は # で始まる hex ではありません`)
  return color as ColorSource
}

export const CHIP_RECIPES: Readonly<Record<ChipKind, ChipRecipe>> = {
  // インデント構造パネル（indentViz/style.ts の TYPE_COLORS）と同じ色。構造と文字の色が一致する
  branch: [panel('if')],
  loop: [panel('for')],
  function: [panel('def')],
  class: [panel('class')],
  assign: [panel('assignment')],
  error: [panel('try')],
  module: [panel('import')],
  flow: [panel('with')],
  // パネルに対応する文が無いもの（式の中の語・記号）は、パネルの「その他」の紫を基にする
  var: [panel('other')],
  logic: [panel('other')],
  compare: [panel('other')],
  arith: [panel('other'), 50, panel('def')],
  bracket: ['muted', 70, 'ink'],
}

/** 文字・ラベルの色は、チップの色にこの割合（%）で本文の色を混ぜる。下地は、エディタの背景にこの割合で混ぜる */
export const TEXT_CHIP_SHARE = 40
export const FILL_CHIP_SHARE = 34

function cssVar(token: ColorSource): string {
  if (token.startsWith('#')) return token
  return `var(--color-${(token as keyof Palette).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)})`
}

export function chipCssColor(recipe: ChipRecipe): string {
  if (recipe.length === 1) return cssVar(recipe[0])
  return `color-mix(in srgb, ${cssVar(recipe[0])} ${recipe[1]}%, ${cssVar(recipe[2])})`
}

/** 種類ごとの `--chip` を決める CSS */
export function chipKindStyles(): string {
  return (Object.entries(CHIP_RECIPES) as Array<[ChipKind, ChipRecipe]>)
    .map(([kind, recipe]) => `.narapy-chip-${kind} { --chip: ${chipCssColor(recipe)}; }`)
    .join('\n')
}
