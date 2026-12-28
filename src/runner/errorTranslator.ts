import { extractErrorSourceLine, findMisusedReservedWord } from './reservedWord'
import { describeMissingDefSpace, findMissingDefSpace } from './missingDefSpace'
import { findErrorReason } from './errorReasons'
import { RULES } from './errorRules'

export interface TranslatedError {
  line: number | null
  errorType: string
  description: string
  // なぜそうなるのか（載っていないエラーでは省く）
  reason?: string
  hint?: string
  // false の場合、description は定型文または部分的な日本語化にとどまり、
  // rawMessage に英語原文が入る（ログ画面での未翻訳バッジ表示に使う）
  matched: boolean
  rawMessage: string
}

// Error/Exception/Warning で終わらない組み込み例外（すべて列挙する必要はなく、
// このプロジェクトが実際に扱うものだけを追加する）
const EXTRA_EXCEPTION_NAMES = new Set([
  'StopIteration',
  'StopAsyncIteration',
  'SystemExit',
  'KeyboardInterrupt',
  'GeneratorExit',
])

function isExceptionTypeName(name: string): boolean {
  return /(?:Error|Exception|Warning)$/.test(name) || EXTRA_EXCEPTION_NAMES.has(name)
}

// 末尾から遡り、インデントなし・例外型名で始まる行を探す。
// ドット区切りの型名（json.decoder.JSONDecodeError 等）や、メッセージを持たない
// 型名のみの行（素の assert 文による AssertionError 等）にも対応するため、
// 「行全体が \w+ とコロン」という単純な最終行マッチではなく型名らしさで判定する。
function findErrorHeader(raw: string): { errorType: string; message: string } | null {
  const lines = raw.split(/\r?\n/)
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(/^([A-Za-z_][\w.]*)(?::\s*(.*))?$/)
    if (!m) continue
    const [, fullType, message = ''] = m
    const errorType = fullType.split('.').pop() ?? fullType
    if (isExceptionTypeName(errorType)) {
      return { errorType, message }
    }
  }
  return null
}

// Python 3.12 は予約語を名前に使っても素の "invalid syntax" しか返さないため、ソース行から見つけた語で説明する
function reservedWordError(keyword: string, line: number | null, message: string): TranslatedError {
  return {
    line,
    errorType: 'SyntaxError',
    description: `"${keyword}" は Python の予約語（特別な意味を持つ言葉）なので、変数名・関数名などには使えません。`,
    hint: `別の名前に変えてください。\n例: ${keyword}_ や my_${keyword}`,
    matched: true,
    rawMessage: message,
  }
}

export interface TranslatedMessage {
  description: string
  reason?: string
  hint?: string
}

// 例外の種類とメッセージだけから日本語にする。入力中の構文チェックと、実行時のエラー表示で
// 文言を共通にするため、トレースバックを持たない呼び出し側（リアルタイム診断）向けに切り出している。
// ルールにない（または総括ルールだけに当たる）ときは null。
// sourceLine はエラーの行。メッセージだけでは分からない誤り（def の後のスペース忘れ）の判定に使う
export function translateErrorMessage(errorType: string, message: string, sourceLine?: string): TranslatedMessage | null {
  const missingSpace = sourceLine === undefined ? null : missingDefSpaceMessage(errorType, message, sourceLine)
  if (missingSpace) return missingSpace
  const rules = RULES[errorType]
  if (!rules) return null
  for (const rule of rules) {
    const m = message.match(rule.pattern)
    if (!m) continue
    if (rule.generic) return null
    const groups = m.slice(1)
    return {
      description: rule.description(...groups),
      reason: findErrorReason(errorType, message) ?? undefined,
      hint: rule.hint?.(...groups),
    }
  }
  return null
}

function missingDefSpaceMessage(errorType: string, message: string, sourceLine: string): TranslatedMessage | null {
  if (errorType !== 'SyntaxError') return null
  const found = findMissingDefSpace(message, sourceLine)
  return found && describeMissingDefSpace(found.name)
}

export function translatePythonError(raw: string): TranslatedError | null {
  const header = findErrorHeader(raw)
  if (!header) return null

  // ユーザーコード行番号を <exec> のトレースから抽出。
  // 関数呼び出しをまたぐと <exec> フレームが複数出るため、実際のエラー発生箇所に近い最後の一致を使う
  const lineMatches = [...raw.matchAll(/File "<exec>", line (\d+)/g)]
  const line = lineMatches.length > 0 ? parseInt(lineMatches[lineMatches.length - 1][1], 10) : null

  const { errorType, message } = header

  const source = extractErrorSourceLine(raw)
  const missingSpace = source === null ? null : missingDefSpaceMessage(errorType, message, source)
  if (missingSpace) return { line, errorType, ...missingSpace, matched: true, rawMessage: message }

  if (errorType === 'SyntaxError' && message.trim() === 'invalid syntax') {
    const reserved = findMisusedReservedWord(raw)
    if (reserved) return reservedWordError(reserved, line, message)
  }

  const rules = RULES[errorType]

  if (rules) {
    for (const rule of rules) {
      const m = message.match(rule.pattern)
      if (m) {
        const groups = m.slice(1)
        return {
          line,
          errorType,
          description: rule.description(...groups),
          reason: rule.generic ? undefined : (findErrorReason(errorType, message) ?? undefined),
          hint: rule.hint?.(...groups),
          matched: !rule.generic,
          rawMessage: message,
        }
      }
    }
  }

  // どのルールにもマッチしなかった場合は英語原文を description に混ぜず、
  // rawMessage 側に退避する（未翻訳バッジ・GitHub Issue起票リンクの元データになる）
  return {
    line,
    errorType,
    description: 'このエラーはまだ日本語で説明できません。',
    matched: false,
    rawMessage: message || errorType,
  }
}
