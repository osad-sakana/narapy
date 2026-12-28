import { toProblemItems } from '../lint/diagnoseMarkers'
import type { Diagnostic } from '../lint/diagnoseResult'
import { toMissingCallProblems } from '../lint/missingCallProblems'
import { translatePythonError } from '../runner/errorTranslator'
import { badgeLabel, type BadgeLabel, type ProblemItem } from '../problems/problemView'
import { CERTAIN_SAMPLES, RULE_SAMPLES, RUNTIME_SAMPLES, SOURCE_SAMPLES } from './samples'

// 一覧はこの順に並べる（Python のエラー → 警告 → Narapy 規則）
export const CATEGORIES = [
  '実行前に分かるエラー', '入力中の診断', '実行時エラー', '警告', 'Narapy規則違反', 'Narapy規則提案',
] as const

export type Category = (typeof CATEGORIES)[number]

export interface CatalogEntry {
  readonly category: Category
  // 画面のカードと同じ色。error=実行できない（実行時エラーは止まる）/ warning=黄 / info=青
  readonly tone: 'error' | 'warning' | 'info'
  readonly badge: BadgeLabel
  readonly errorType?: string
  readonly title: string
  readonly reason?: string
  readonly hint?: string
}

const AT = { line: 1, col: 1, endLine: 1, endCol: 2 }
const MISPLACED_PLACES = ['in_method', 'outside_class', 'in_function'] as const

function fromItem(category: Category, item: ProblemItem): CatalogEntry {
  const tone = item.isRule && item.severity === 'warning' ? 'info' : item.severity
  return { category, tone, badge: badgeLabel(item), errorType: item.errorType, title: item.title, reason: item.reason, hint: item.hint }
}

function fromDiagnostics(category: Category, diagnostics: readonly Diagnostic[]): CatalogEntry[] {
  return toProblemItems(diagnostics).map(item => fromItem(category, item))
}

function ruleEntries(): CatalogEntry[] {
  return RULE_SAMPLES.flatMap(([code, severity, params]) =>
    fromDiagnostics(severity === 'error' ? 'Narapy規則違反' : 'Narapy規則提案', [
      { ...AT, kind: 'rule', severity, code, params },
    ]))
}

function certainEntries(): CatalogEntry[] {
  return fromDiagnostics('実行前に分かるエラー', CERTAIN_SAMPLES.map(([code, errorType, params]) =>
    ({ ...AT, kind: 'runtime_error', severity: 'error', code, errorType, params })))
}

function typingEntries(): CatalogEntry[] {
  return fromDiagnostics('入力中の診断', [
    { ...AT, kind: 'undefined_name', severity: 'error', name: 'pritn', suggestion: 'print' },
    { ...AT, kind: 'call_arguments', severity: 'error', name: 'greet', problem: 'missing', missing: ['name'] },
    { ...AT, kind: 'call_arguments', severity: 'error', name: 'greet', problem: 'too_many', expected: 0, given: 1 },
    { ...AT, kind: 'undefined_name', severity: 'error', name: 'Print', suggestion: 'print' },
  ])
}

function sourceEntries(): CatalogEntry[] {
  return SOURCE_SAMPLES.flatMap(([errorType, msg, line, lines]) => {
    // 行の途中の : 忘れを区別できるように、エラーの位置は 2 つ目の文の始まりにする
    const at = lines[line - 1].indexOf(' print(')
    const col = at > 0 ? at + 2 : lines[line - 1].length + 1
    const diagnostic: Diagnostic = {
      ...AT, kind: 'syntax', severity: 'error', errorType, msg, line, col, sourceLine: lines[line - 1],
    }
    return toProblemItems([diagnostic], lines).map(item => fromItem('入力中の診断', item))
  })
}

function warningEntries(): CatalogEntry[] {
  const comparison = fromDiagnostics('警告', [
    { ...AT, kind: 'unused_comparison', severity: 'warning' },
    ...MISPLACED_PLACES.map(place => ({
      ...AT, kind: 'misplaced_def' as const, severity: 'warning' as const, place,
      name: 'bark', className: 'Dog', parentName: 'run', parentLine: 1, useLine: 5, expectedIndent: 4,
    })),
  ])
  const missingCall = toMissingCallProblems([
    { name: 'print', kind: 'expr', line: 1, col: 1, endCol: 6 },
    { name: 'is_ready', kind: 'if', line: 1, col: 4, endCol: 12 },
  ]).map(item => fromItem('警告', item))
  return [...comparison, ...missingCall]
}

// 予約語を名前に使ったエラーは、エラー行のソースから判断するのでトレースバックの形で渡す
const RESERVED_WORD_TRACEBACK = '  File "<exec>", line 1\n    class = 1\n          ^\nSyntaxError: invalid syntax'

function runtimeEntries(): CatalogEntry[] {
  const samples = RUNTIME_SAMPLES.map(([errorType, message]) => `${errorType}: ${message}`)
  return [...samples, RESERVED_WORD_TRACEBACK].flatMap(raw => {
    const translated = translatePythonError(raw)
    if (!translated) return []
    const { errorType, description, reason, hint } = translated
    return [{ category: '実行時エラー' as const, tone: 'error' as const, badge: 'エラー' as const, errorType, title: description, reason, hint }]
  })
}

export function buildCatalog(): CatalogEntry[] {
  return [...certainEntries(), ...typingEntries(), ...sourceEntries(), ...runtimeEntries(), ...warningEntries(), ...ruleEntries()]
}

// 空白で区切った語をすべて含むものを返す（大文字・小文字は区別しない）。category が null なら全分類
export function searchCatalog(
  entries: readonly CatalogEntry[],
  query: string,
  category: Category | null,
): CatalogEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return entries.filter(entry => {
    if (category !== null && entry.category !== category) return false
    const text = [entry.category, entry.badge, entry.errorType, entry.title, entry.reason, entry.hint].join('\n').toLowerCase()
    return words.every(word => text.includes(word))
  })
}
