// `def__init__(self):` のように def の後の半角スペースを忘れた行を見つける。
// Python は関数呼び出しと読むので素の "invalid syntax" などしか返さず、メッセージだけでは分からない
import { stripStringsAndComments } from './reservedWord'
import { defWithoutSpaceReason } from './errorReasons'

// より具体的なメッセージ（カンマ忘れ・閉じ忘れなど）は、そちらの説明を優先する
const TARGET_MESSAGES = new Set(['invalid syntax', 'illegal target for annotation'])

// def で始まるが、ふつうに呼び出す名前
const CALL_NAMES = new Set(['default', 'defaultdict'])

const HEAD = /^(\s*)(async\s+)?(def([\p{L}_][\p{L}\p{N}_]*))\s*\(/u
const AFTER_PARAMS = /^\s*(?:->[^:]*)?:/

export interface MissingDefSpace {
  readonly name: string
  // def と名前をつなげて書いた部分の範囲（行頭からの UTF-16 の文字位置）
  readonly start: number
  readonly end: number
}

// open の位置の "(" に対応する ")" の次の位置。閉じていなければ -1
function afterClosingParen(text: string, open: number): number {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth += 1
    if (text[i] === ')') depth -= 1
    if (depth === 0) return i + 1
  }
  return -1
}

export function findMissingDefSpace(message: string, sourceLine: string): MissingDefSpace | null {
  if (!TARGET_MESSAGES.has(message.trim())) return null
  const line = stripStringsAndComments(sourceLine)
  const head = line.match(HEAD)
  if (!head) return null
  const [matched, indent, asyncPrefix = '', joined, name] = head
  if (CALL_NAMES.has(joined)) return null

  const rest = afterClosingParen(line, matched.length - 1)
  if (rest < 0 || !AFTER_PARAMS.test(line.slice(rest))) return null

  const start = indent.length + asyncPrefix.length
  return { name, start, end: start + joined.length }
}

export function describeMissingDefSpace(name: string): { description: string; reason: string; hint: string } {
  return {
    description: `「def」と「${name}」の間に、半角スペースがありません。`,
    reason: defWithoutSpaceReason(name),
    hint: `「def ${name}(...):」のように、def の後に半角スペースを入れてください。`,
  }
}
