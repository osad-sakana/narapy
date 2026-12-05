/**
 * Python のソースを、チップを付けるのに必要なだけトークンに分ける。
 * 文字列・コメントは読み飛ばし（f 文字列の { } の中だけコードとして読む）、論理行ごとにまとめる。
 * 構文が壊れていても例外は出さず、読めた範囲で返す。
 */
export type TokenType = 'word' | 'op' | 'number' | 'string'

/** いちばん内側のかっこ。def の仮引数と、呼び出し・括弧を区別する */
export type BracketKind = 'def' | 'call' | 'index' | 'brace' | 'field'

export interface Token {
  readonly type: TokenType
  readonly text: string
  readonly start: number
  readonly end: number
  /** このトークンを囲むかっこの数 */
  readonly depth: number
  /** このトークンを囲む、いちばん内側のかっこ */
  readonly bracket: BracketKind | null
}

export interface LogicalLine {
  readonly indent: number
  readonly tokens: readonly Token[]
}

const OPERATORS: readonly string[] = [
  '**=', '//=', '>>=', '<<=', '...',
  '->', ':=', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '@=', '&=', '|=', '^=', '**', '//', '<<', '>>',
  '+', '-', '*', '/', '%', '@', '&', '|', '^', '~', '<', '>', '=', ':', '.', ',', ';', '!', '(', ')', '[', ']', '{', '}',
]
const OPENERS = new Set(['(', '[', '{'])
const CLOSERS = new Set([')', ']', '}'])
const STRING_PREFIX = /^(?:[rRuUbBfF]|[rR][bBfF]|[bBfF][rR])$/
const WORD = /[\p{L}_][\p{L}\p{N}_]*/uy
const NUMBER = /(?:0[xX][0-9a-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?[jJ]?)/y

type FieldEnd = 'close' | 'spec' | 'conversion' | 'abort' | 'eof'

class Lexer {
  private pos = 0
  private tokens: Token[] = []
  private stack: BracketKind[] = []
  private readonly lines: LogicalLine[] = []
  private indent = 0

  constructor(private readonly src: string) {}

  run(): LogicalLine[] {
    this.startLine()
    this.read(null)
    this.endLine()
    return this.lines
  }

  private get top(): BracketKind | null {
    return this.stack[this.stack.length - 1] ?? null
  }

  private push(token: Omit<Token, 'depth' | 'bracket'>, depth = this.stack.length, bracket = this.top): void {
    this.tokens.push({ ...token, depth, bracket })
  }

  private endLine(): void {
    if (this.tokens.length > 0) this.lines.push({ indent: this.indent, tokens: this.tokens })
    this.tokens = []
  }

  /** 行頭の空白を読み、空行・コメントだけの行は飛ばす */
  private startLine(): void {
    for (;;) {
      let width = 0
      let i = this.pos
      while (i < this.src.length && (this.src[i] === ' ' || this.src[i] === '\t' || this.src[i] === '\r')) {
        width += this.src[i] === '\t' ? 8 : this.src[i] === ' ' ? 1 : 0
        i += 1
      }
      const ch = this.src[i]
      if (ch === '\n') {
        this.pos = i + 1
        continue
      }
      if (ch === '#') {
        while (i < this.src.length && this.src[i] !== '\n') i += 1
        this.pos = Math.min(i + 1, this.src.length)
        if (i >= this.src.length) return
        continue
      }
      this.pos = i
      this.indent = width
      return
    }
  }

  private defHead(): boolean {
    const first = this.tokens[0]?.text
    const head = first === 'async' ? this.tokens[1]?.text : first
    return head === 'def'
  }

  /**
   * トークンを読む。fieldBase が数値なら f 文字列の { } の中で、
   * その深さの `}` `:` `!` で止まる。
   */
  private read(fieldBase: number | null): FieldEnd {
    const { src } = this
    while (this.pos < src.length) {
      const ch = src[this.pos]
      if (ch === '\n') {
        if (fieldBase !== null && !this.multiline) return 'abort'
        this.pos += 1
        if (this.stack.length === 0) {
          this.endLine()
          this.startLine()
        }
        continue
      }
      if (ch === ' ' || ch === '\t' || ch === '\r') {
        this.pos += 1
        continue
      }
      if (ch === '\\' && (src[this.pos + 1] === '\n' || src[this.pos + 1] === '\r')) {
        this.pos += src[this.pos + 1] === '\r' ? 3 : 2
        continue
      }
      if (ch === '#') {
        while (this.pos < src.length && src[this.pos] !== '\n') this.pos += 1
        continue
      }
      if (fieldBase !== null && this.stack.length === fieldBase) {
        const end = this.fieldEnd(ch)
        if (end !== null) return end
      }
      this.readToken(ch, fieldBase)
    }
    return 'eof'
  }

  private fieldEnd(ch: string): FieldEnd | null {
    if (ch === '}') return 'close'
    if (ch === ':') return 'spec'
    if (ch === '!' && this.src[this.pos + 1] !== '=') return 'conversion'
    return null
  }

  private multiline = true

  private readToken(ch: string, fieldBase: number | null): void {
    const start = this.pos
    if (ch === '"' || ch === "'") {
      this.readString(start, start, '')
      return
    }
    WORD.lastIndex = start
    const word = WORD.exec(this.src)?.[0]
    if (word !== undefined) {
      const quote = this.src[start + word.length]
      if ((quote === '"' || quote === "'") && STRING_PREFIX.test(word)) {
        this.readString(start, start + word.length, word)
        return
      }
      this.pos = start + word.length
      this.push({ type: 'word', text: word, start, end: this.pos })
      return
    }
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(this.src[start + 1] ?? ''))) {
      NUMBER.lastIndex = start
      const number = NUMBER.exec(this.src)?.[0] ?? ch
      this.pos = start + number.length
      this.push({ type: 'number', text: number, start, end: this.pos })
      return
    }
    this.readOperator(fieldBase)
  }

  private readOperator(fieldBase: number | null): void {
    const start = this.pos
    const op = OPERATORS.find((candidate) => this.src.startsWith(candidate, start))
    if (op === undefined) {
      this.pos += 1
      return
    }
    this.pos += op.length
    if (op === '=' && fieldBase !== null && this.stack.length === fieldBase && this.isDebugEquals()) return
    if (OPENERS.has(op)) {
      this.push({ type: 'op', text: op, start, end: this.pos })
      this.stack.push(this.bracketKind(op))
      return
    }
    if (CLOSERS.has(op)) {
      if (this.top !== null && this.top !== 'field') this.stack.pop()
      this.push({ type: 'op', text: op, start, end: this.pos })
      return
    }
    this.push({ type: 'op', text: op, start, end: this.pos })
  }

  /** f"{x=}" の = は代入ではない */
  private isDebugEquals(): boolean {
    const rest = this.src.slice(this.pos).trimStart()
    return rest.startsWith('}') || rest.startsWith('!') || rest.startsWith(':')
  }

  private bracketKind(opener: string): BracketKind {
    if (opener === '[') return 'index'
    if (opener === '{') return 'brace'
    return this.defHead() && this.stack.length === 0 ? 'def' : 'call'
  }

  /** 文字列を読み飛ばす。f 文字列の { } の中は、コードとして読む */
  private readString(start: number, quotePos: number, prefix: string): void {
    const { src } = this
    const q = src[quotePos]
    const triple = src.startsWith(q.repeat(3), quotePos)
    const isF = /[fF]/.test(prefix)
    let i = quotePos + (triple ? 3 : 1)
    while (i < src.length) {
      const c = src[i]
      if (c === '\\') {
        i += 2
        continue
      }
      if (triple ? src.startsWith(q.repeat(3), i) : c === q) {
        i += triple ? 3 : 1
        break
      }
      if (!triple && c === '\n') break
      if (isF && c === '{') {
        if (src[i + 1] === '{') {
          i += 2
          continue
        }
        this.pos = i + 1
        this.readField(triple)
        i = this.pos
        continue
      }
      i += 1
    }
    this.pos = Math.min(i, src.length)
    this.push({ type: 'string', text: '', start, end: this.pos })
  }

  /** `{` の次から、対応する `}` の次までを読む（書式指定の中の入れ子の { } も） */
  private readField(multiline: boolean): void {
    const base = this.stack.length + 1
    const saved = this.multiline
    this.multiline = multiline
    this.stack.push('field')
    let end = this.read(base)
    if (end === 'conversion') {
      while (this.pos < this.src.length && !'}:\n'.includes(this.src[this.pos])) this.pos += 1
      end = this.src[this.pos] === ':' ? 'spec' : this.src[this.pos] === '}' ? 'close' : 'abort'
    }
    if (end === 'spec') {
      this.pos += 1
      this.readSpec(multiline)
    } else if (end === 'close') {
      this.pos += 1
    }
    this.stack.length = base - 1
    this.multiline = saved
  }

  private readSpec(multiline: boolean): void {
    while (this.pos < this.src.length) {
      const c = this.src[this.pos]
      if (c === '}') {
        this.pos += 1
        return
      }
      if (c === '\n' && !multiline) return
      if (c === '{') {
        this.pos += 1
        this.readField(multiline)
        continue
      }
      this.pos += 1
    }
  }
}

export function tokenize(source: string): LogicalLine[] {
  return new Lexer(source).run()
}
