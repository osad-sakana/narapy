import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PALETTES, type Palette } from '../theme/palette'
import { CHIP_RECIPES, FILL_CHIP_SHARE, TEXT_CHIP_SHARE, chipCssColor, chipKindStyles, type ChipRecipe, type ColorSource } from './chipColors'
import type { ChipKind } from './labels'

type Rgb = readonly [number, number, number]

function parse(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** CSS の color-mix(in srgb, a share%, b) と同じ */
function mix(a: Rgb, share: number, b: Rgb): Rgb {
  return [0, 1, 2].map((i) => (a[i] * share + b[i] * (100 - share)) / 100) as unknown as Rgb
}

function luminance([r, g, b]: Rgb): number {
  const lin = (v: number): number => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

function source(token: ColorSource, palette: Palette): Rgb {
  return parse(token.startsWith('#') ? token : palette[token as keyof Palette])
}

function resolve(recipe: ChipRecipe, palette: Palette): Rgb {
  const first = source(recipe[0], palette)
  return recipe.length === 1 ? first : mix(first, recipe[1], source(recipe[2], palette))
}

const KINDS = Object.keys(CHIP_RECIPES) as ChipKind[]

describe.each(Object.entries(PALETTES))('%s テーマ', (_theme, palette) => {
  it.each(KINDS)('%s: 文字とチップ、ラベルと背景のコントラストが 4.5 以上', (kind) => {
    const chip = resolve(CHIP_RECIPES[kind], palette)
    const editor = parse(palette.editor)
    const text = mix(chip, TEXT_CHIP_SHARE, parse(palette.ink))
    const fill = mix(chip, FILL_CHIP_SHARE, editor)
    expect(contrast(text, fill)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(text, editor)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('CSS', () => {
  it('テーマのトークンから color-mix で作る', () => {
    expect(chipCssColor(['codeFunc'])).toBe('var(--color-code-func)')
    expect(chipCssColor(['danger', 55, 'codeKeyword'])).toBe(
      'color-mix(in srgb, var(--color-danger) 55%, var(--color-code-keyword))',
    )
  })
  it('src/style.css の種類ごとの色が、レシピと一致する（ずれたらここで落ちる）', () => {
    const css = readFileSync(new URL('../style.css', import.meta.url), 'utf-8')
    for (const line of chipKindStyles().split('\n')) expect(css).toContain(line)
    // 文字・下地の混ぜる割合も、コントラストのテストと同じ値で描かれている
    expect(css).toContain(`var(--chip) ${TEXT_CHIP_SHARE}%, var(--color-ink)`)
    expect(css).toContain(`var(--chip) ${FILL_CHIP_SHARE}%, var(--color-editor)`)
  })
})
