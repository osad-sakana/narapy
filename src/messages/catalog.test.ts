import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildCatalog, CATEGORIES, searchCatalog } from './catalog'
import { CERTAIN_SAMPLES, RULE_SAMPLES, RUNTIME_SAMPLES } from './samples'

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf-8')

// 文言の表にあるキー（`  name: p => ({` の形）
const tableKeys = (path: string): string[] =>
  [...source(path).matchAll(/^ {2}(\w+): (?:p|\(\)) => \(\{/gm)].map(m => m[1])

describe('メッセージ一覧', () => {
  it('すべての規則と確実なエラーに例がある', () => {
    expect(RULE_SAMPLES.map(([code]) => code).sort()).toEqual(tableKeys('../rules/describeRule.ts').sort())
    expect(CERTAIN_SAMPLES.map(([code]) => code).sort()).toEqual(tableKeys('../rules/describeRuntime.ts').sort())
  })

  it('実行時エラーの翻訳ルールはすべて例がある', () => {
    const patterns = [...source('../runner/errorRules.ts').matchAll(/^ {6}pattern: \/(.+)\/,$/gm)]
      .map(m => new RegExp(m[1]))
    expect(patterns.length).toBeGreaterThan(50)
    const uncovered = patterns.filter(p => !RUNTIME_SAMPLES.some(([, message]) => p.test(message)))
    expect(uncovered).toEqual([])
  })

  it('どの項目も日本語の文言を持つ', () => {
    const entries = buildCatalog()
    expect(entries.filter(e => !e.title || e.title.includes('まだ日本語で説明できません'))).toEqual([])
    expect(entries.filter(e => e.category === '実行時エラー')).toHaveLength(RUNTIME_SAMPLES.length + 1)
    expect(searchCatalog(entries, '予約語 class', '実行時エラー').length).toBeGreaterThan(0)
  })

  // エラー行を見て作る文言（issue #130）
  it.each([
    '大文字と小文字が違います',
    '「else if」という書き方はできません',
    '「else」には条件を書けません',
    '最後に「:」がありません',
    '「:」が足りない場所があります',
    '半角スペースがありません',
    '中身が、字下げされていません',
    '字下げが、深すぎます',
    'どの行ともそろっていません',
    'タブと空白が混ざっています',
  ])('エラー行を見る説明が載っている: %s', words => {
    expect(buildCatalog().some(e => e.title.includes(words))).toBe(true)
  })

  it('Python のエラー、警告、Narapy 規則の順に分類ごとに並べる', () => {
    const order = buildCatalog().map(e => CATEGORIES.indexOf(e.category))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(CATEGORIES.indexOf('警告')).toBeGreaterThan(CATEGORIES.indexOf('実行時エラー'))
    expect(CATEGORIES.indexOf('Narapy規則違反')).toBeGreaterThan(CATEGORIES.indexOf('警告'))
  })

  it('語と分類で絞り込む', () => {
    const entries = buildCatalog()
    expect(searchCatalog(entries, 'zerodivisionerror', null).length).toBeGreaterThanOrEqual(2)
    expect(searchCatalog(entries, '定数 中身', null).map(e => e.category)).toEqual(['Narapy規則違反'])
    expect(searchCatalog(entries, '', 'Narapy規則提案').map(e => e.tone)).toEqual(Array(10).fill('info'))
    expect(searchCatalog(entries, 'そんな語はない', null)).toEqual([])
  })
})
