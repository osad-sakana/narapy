import type { Palette } from '../theme/palette'
import type { ChipKind } from './labels'

/**
 * 種類ごとの色の作り方。テーマのトークンから作るので、ライトにもダークにもそのまま合う。
 * [トークン] はそのままの色、[a, 割合, b] は a を割合%、b を残りで混ぜた色。
 * コントラスト（文字とチップ 4.5 以上）は chipColors.test.ts が、両テーマの hex で確かめる。
 */
export type ChipRecipe = readonly [keyof Palette] | readonly [keyof Palette, number, keyof Palette]

export const CHIP_RECIPES: Readonly<Record<ChipKind, ChipRecipe>> = {
  var: ['codeFunc'],
  function: ['codeString'],
  class: ['codeFunc', 50, 'codeKeyword'],
  branch: ['codeNumber'],
  loop: ['codeKeyword'],
  logic: ['danger', 55, 'codeKeyword'],
  compare: ['codeNumber', 55, 'codeString'],
  assign: ['codeBuiltin'],
  bracket: ['muted', 70, 'ink'],
  error: ['danger'],
  module: ['codeKeyword', 40, 'codeBuiltin'],
  flow: ['codeNumber', 40, 'danger'],
  arith: ['ink', 40, 'accent'],
}

/** 文字・ラベルの色は、チップの色にこの割合（%）で本文の色を混ぜる。下地は、エディタの背景にこの割合で混ぜる */
export const TEXT_CHIP_SHARE = 65
export const FILL_CHIP_SHARE = 34

function cssVar(token: keyof Palette): string {
  return `var(--color-${token.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)})`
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
