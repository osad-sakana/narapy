import { CONTEXT_MARKS, OPERATOR_MARKS, WORD_MARKS, type Chip, type Mark } from './labels'
import { callMark, collectDeclarations } from './calls'
import { tokenize, type LogicalLine, type Token } from './tokenize'

export type { Chip, ChipKind } from './labels'
export { CHIP_LABELS } from './labels'

/**
 * Python のコードに、チップ（色付きの下地）を付ける範囲を求める。純粋関数（DOM・Monaco に触れない）。
 * 対象は、どんなコードでも書き方が変わらない部分だけ（予約語・記号・かっこ）。名前・値・文字列・コメントには付けない。
 */

interface Span {
  readonly start: number
  readonly end: number
  readonly mark: Mark
  readonly join?: 'start' | 'end'
  readonly note?: true
}

type Family = 'if' | 'for' | 'while' | 'try' | 'match' | 'other'

interface Block {
  readonly indent: number
  readonly family: Family
}

interface LineContext {
  readonly tokens: readonly Token[]
  /** 文の先頭の位置（async の次） */
  readonly head: number
  readonly headWord: string
  readonly receivers: ReadonlySet<string>
  readonly declared: ReturnType<typeof collectDeclarations>
  readonly sibling: Block | undefined
  readonly parent: Block | undefined
}

const BRACKETS = new Set(['(', ')', '[', ']', '{', '}'])
const KEYWORDS_BEFORE_OPERAND = new Set([
  'return', 'in', 'and', 'or', 'not', 'if', 'elif', 'else', 'yield', 'lambda', 'await', 'while', 'assert', 'del', 'for', 'is',
])
const NOT_A_SOFT_KEYWORD_NEXT = new Set(['=', '.', ',', ')', ']', '}', ':', ';', ':=', '+=', '-=', '*=', '/=', '->'])
const FAMILY_OF: Readonly<Record<string, Family>> = {
  if: 'if', elif: 'if', for: 'for', while: 'while', try: 'try', except: 'try', finally: 'try',
}

function textOf(tokens: readonly Token[], index: number): string | undefined {
  return tokens[index]?.text
}

function isOperand(token: Token | undefined): boolean {
  if (token === undefined) return false
  if (token.type === 'number' || token.type === 'string') return true
  if (token.type === 'word') return !KEYWORDS_BEFORE_OPERAND.has(token.text)
  return token.text === ')' || token.text === ']' || token.text === '}'
}

function headOf(tokens: readonly Token[]): number {
  return tokens[0]?.text === 'async' ? 1 : 0
}

/** 見出しの行（match / case）として読めるか。名前として使われている match / case を除くため */
function isSoftHeader(tokens: readonly Token[], head: number, word: 'match' | 'case'): boolean {
  if (textOf(tokens, head) !== word || tokens.length < head + 3) return false
  if (textOf(tokens, tokens.length - 1) !== ':') return false
  const next = tokens[head + 1]
  return !(next.type === 'op' && NOT_A_SOFT_KEYWORD_NEXT.has(next.text))
}

function familyOf(tokens: readonly Token[], head: number, sibling: Block | undefined): Family {
  const word = textOf(tokens, head) ?? ''
  if (word === 'match') return isSoftHeader(tokens, head, 'match') ? 'match' : 'other'
  if (word === 'else') return sibling?.family ?? 'other'
  return FAMILY_OF[word] ?? 'other'
}

function span(token: Token, mark: Mark, last: Token = token): Span {
  return { start: token.start, end: last.end, mark }
}

function forMark(tokens: readonly Token[], index: number): Mark {
  const base = tokens[index]
  for (let j = index + 1; j < tokens.length; j += 1) {
    const token = tokens[j]
    if (token.text === 'in' && token.depth === base.depth && token.type === 'word') {
      const isRange = textOf(tokens, j + 1) === 'range' && textOf(tokens, j + 2) === '('
      return isRange ? CONTEXT_MARKS.forTimes : CONTEXT_MARKS.forIn
    }
  }
  return CONTEXT_MARKS.forIn
}

function elseMark(ctx: LineContext, index: number): Mark {
  if (index !== ctx.head) return CONTEXT_MARKS.else
  const family = ctx.sibling?.family
  if (family === 'for' || family === 'while') return CONTEXT_MARKS.elseLoop
  if (family === 'try') return CONTEXT_MARKS.elseTry
  return CONTEXT_MARKS.else
}

function asMark(headWord: string): Mark {
  if (headWord === 'with') return CONTEXT_MARKS.asWith
  if (headWord === 'except') return CONTEXT_MARKS.asExcept
  if (headWord === 'case' || headWord === 'match') return CONTEXT_MARKS.asCase
  return CONTEXT_MARKS.asImport
}

interface LineState {
  /** for の in を待っているかっこの深さ */
  readonly pendingIn: Set<number>
  /** for を見たかっこの深さ（そのあとの if は絞り込み） */
  readonly seenFor: Set<number>
  /** 直前のトークンとまとめて 1 つにしたので、飛ばす位置 */
  skip: number
}

function ifMark(ctx: LineContext, state: LineState, token: Token, index: number): Mark {
  if (index === ctx.head) return CONTEXT_MARKS.if
  if (ctx.headWord === 'case') return CONTEXT_MARKS.ifGuard
  return state.seenFor.has(token.depth) ? CONTEXT_MARKS.ifFilter : CONTEXT_MARKS.ifTernary
}

function wordSpan(ctx: LineContext, state: LineState, index: number): Span | null {
  const { tokens } = ctx
  const token = tokens[index]
  if (tokens[index - 1]?.text === '.' && tokens[index - 1].type === 'op') return null
  const next = tokens[index + 1]
  switch (token.text) {
    case 'if':
      return span(token, ifMark(ctx, state, token, index))
    case 'else':
      return span(token, elseMark(ctx, index))
    case 'for': {
      state.pendingIn.add(token.depth)
      state.seenFor.add(token.depth)
      return span(token, forMark(tokens, index))
    }
    case 'in': {
      if (state.pendingIn.delete(token.depth)) return span(token, CONTEXT_MARKS.inFor)
      return span(token, CONTEXT_MARKS.inMember)
    }
    case 'not': {
      if (next?.text === 'in' && next.type === 'word') {
        state.skip = index + 1
        return span(token, CONTEXT_MARKS.notIn, next)
      }
      return span(token, WORD_MARKS.not)
    }
    case 'is': {
      if (next?.text === 'not' && next.type === 'word') {
        state.skip = index + 1
        return span(token, CONTEXT_MARKS.isNot, next)
      }
      return span(token, CONTEXT_MARKS.is)
    }
    case 'as':
      return span(token, asMark(ctx.headWord))
    case 'from':
      return span(token, ctx.headWord === 'raise' ? CONTEXT_MARKS.fromRaise : CONTEXT_MARKS.from)
    case 'yield': {
      if (next?.text === 'from' && next.type === 'word') {
        state.skip = index + 1
        return span(token, CONTEXT_MARKS.yieldFrom, next)
      }
      return span(token, CONTEXT_MARKS.yield)
    }
    case 'match':
      return index === ctx.head && isSoftHeader(tokens, ctx.head, 'match') ? span(token, CONTEXT_MARKS.match) : null
    case 'case':
      return index === ctx.head && ctx.parent?.family === 'match' && isSoftHeader(tokens, ctx.head, 'case')
        ? span(token, CONTEXT_MARKS.case)
        : null
    case 'self':
    case 'cls':
      return ctx.receivers.has(token.text) ? span(token, token.text === 'self' ? CONTEXT_MARKS.self : CONTEXT_MARKS.cls) : null
    case '__init__':
      return ctx.headWord === 'def' && index === ctx.head + 1 ? span(token, CONTEXT_MARKS.init) : null
    default: {
      const mark = Object.hasOwn(WORD_MARKS, token.text) ? WORD_MARKS[token.text] : undefined
      return mark === undefined ? null : span(token, mark)
    }
  }
}

/** `*` `**` が、二項演算ではなく、まとめる・展開する記号として使われているか */
function isStarPrefix(tokens: readonly Token[], index: number): boolean {
  const prev = tokens[index - 1]
  if (isOperand(prev)) return false
  const next = tokens[index + 1]
  return next !== undefined && (next.type === 'word' || next.text === '(' || next.text === '[' || next.text === '{')
}

function starMark(ctx: LineContext, index: number): Mark {
  const token = ctx.tokens[index]
  if (token.bracket === 'def') return CONTEXT_MARKS.collect
  const assignsAfter = token.depth === 0 && ctx.tokens.slice(index + 1).some((t) => t.depth === 0 && t.text === '=')
  const inForTarget = ctx.headWord === 'for' && token.depth === 0
  return assignsAfter || inForTarget ? CONTEXT_MARKS.collect : CONTEXT_MARKS.spread
}

function equalsMark(token: Token): Mark {
  if (token.bracket === 'def') return CONTEXT_MARKS.default
  if (token.bracket === 'call') return CONTEXT_MARKS.argument
  return CONTEXT_MARKS.assign
}

function operatorSpan(ctx: LineContext, index: number): Span | null {
  const { tokens } = ctx
  const token = tokens[index]
  const { text } = token
  if (BRACKETS.has(text)) return span(token, CONTEXT_MARKS.bracket)
  if (text === ':') return token.bracket === 'index' ? span(token, CONTEXT_MARKS.bracket) : null
  if (text === '=') return span(token, equalsMark(token))
  if (text === '@') return span(token, index === 0 ? CONTEXT_MARKS.decorator : CONTEXT_MARKS.matmul)
  if (text === '|' && ctx.headWord === 'case') return span(token, CONTEXT_MARKS.caseOr)
  if (text === '*' || text === '**') {
    if (!isStarPrefix(tokens, index)) return text === '**' && token.type === 'op' ? span(token, OPERATOR_MARKS['**']) : null
    return span(token, starMark(ctx, index))
  }
  const mark = Object.hasOwn(OPERATOR_MARKS, text) ? OPERATOR_MARKS[text] : undefined
  return mark === undefined ? null : span(token, mark)
}

const EMPTY_PAIRS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' }

/** 間に何もない () [] {} は、かっこ 2 つを 1 つの帯に見せる（Monaco は文字ごとに描くので、2 つのチップに join の印を付ける） */
function emptyBracketSpans(tokens: readonly Token[], index: number): Span[] | null {
  const open = tokens[index]
  const close = tokens[index + 1]
  if (close === undefined || close.type !== 'op' || EMPTY_PAIRS[open.text] !== close.text) return null
  if (close.start !== open.end) return null
  return [
    { ...span(open, CONTEXT_MARKS.bracket), join: 'start' },
    { ...span(close, CONTEXT_MARKS.bracket), join: 'end' },
  ]
}

function lineSpans(ctx: LineContext): Span[] {
  const state: LineState = { pendingIn: new Set(), seenFor: new Set(), skip: -1 }
  const spans: Span[] = []
  ctx.tokens.forEach((token, index) => {
    if (index <= state.skip) return
    if (token.type === 'word') {
      const found = wordSpan(ctx, state, index)
      if (found !== null) spans.push(found)
      else {
        const call = callMark(ctx.tokens, index, ctx.declared)
        if (call !== null) spans.push({ ...span(token, call), note: true })
      }
    } else if (token.type === 'op') {
      const empty = emptyBracketSpans(ctx.tokens, index)
      if (empty !== null) {
        spans.push(...empty)
        state.skip = index + 1
        return
      }
      const found = operatorSpan(ctx, index)
      if (found !== null) spans.push(found)
    }
  })
  return spans
}

/** def の第 1 引数が self / cls なら、そのファイルでは self / cls を「自分自身」として扱う */
function receiversOf(line: LogicalLine, known: ReadonlySet<string>): ReadonlySet<string> {
  const head = headOf(line.tokens)
  if (textOf(line.tokens, head) !== 'def') return known
  const open = line.tokens.findIndex((t) => t.text === '(' && t.type === 'op')
  const first = open < 0 ? undefined : line.tokens[open + 1]
  if (first === undefined || (first.text !== 'self' && first.text !== 'cls')) return known
  return new Set([...known, first.text])
}

/** 行頭のインデントから、同じ深さの直前の文（else の相手）と、ひとつ外側の文（case の match）を調べる */
function enterBlock(blocks: Block[], indent: number): { sibling: Block | undefined; parent: Block | undefined } {
  while (blocks.length > 0 && blocks[blocks.length - 1].indent > indent) blocks.pop()
  const last = blocks[blocks.length - 1]
  const sibling = last?.indent === indent ? last : undefined
  const parent = sibling === undefined ? last : blocks[blocks.length - 2]
  return { sibling, parent }
}

function recordBlock(blocks: Block[], indent: number, family: Family): void {
  const last = blocks[blocks.length - 1]
  if (last?.indent === indent) blocks[blocks.length - 1] = { indent, family }
  else blocks.push({ indent, family })
}

function lineStarts(source: string): number[] {
  const starts = [0]
  for (let i = 0; i < source.length; i += 1) if (source[i] === '\n') starts.push(i + 1)
  return starts
}

function lineIndexOf(starts: readonly number[], offset: number): number {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (starts[mid] <= offset) low = mid
    else high = mid - 1
  }
  return low
}

function toChip(starts: readonly number[], found: Span): Chip | null {
  const line = lineIndexOf(starts, found.start)
  if (lineIndexOf(starts, found.end - 1) !== line) return null
  return {
    line: line + 1,
    startColumn: found.start - starts[line] + 1,
    endColumn: found.end - starts[line] + 1,
    kind: found.mark.kind,
    label: found.mark.label,
    ...(found.join === undefined ? {} : { join: found.join }),
    ...(found.note === undefined ? {} : { note: true as const }),
  }
}

export function syntaxChips(source: string): Chip[] {
  const starts = lineStarts(source)
  const blocks: Block[] = []
  let receivers: ReadonlySet<string> = new Set()
  const chips: Chip[] = []
  const logicalLines = tokenize(source)
  const declared = collectDeclarations(logicalLines)
  for (const line of logicalLines) {
    const { sibling, parent } = enterBlock(blocks, line.indent)
    const head = headOf(line.tokens)
    receivers = receiversOf(line, receivers)
    const ctx: LineContext = {
      tokens: line.tokens, head, headWord: textOf(line.tokens, head) ?? '', receivers, declared, sibling, parent,
    }
    for (const found of lineSpans(ctx)) {
      const chip = toChip(starts, found)
      if (chip !== null) chips.push(chip)
    }
    recordBlock(blocks, line.indent, familyOf(line.tokens, head, sibling))
  }
  return chips.sort((a, b) => a.line - b.line || a.startColumn - b.startColumn)
}
