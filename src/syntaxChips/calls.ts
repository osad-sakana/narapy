import { CONTEXT_MARKS, callValueMark, type Mark } from './labels'
import type { LogicalLine, Token } from './tokenize'

/** 関数呼び出し（名前 + `(`）の名前に付けるラベルを決める。純粋関数 */

const NOT_A_CALL_NAME = new Set([
  'if', 'elif', 'while', 'for', 'in', 'is', 'not', 'and', 'or', 'return', 'yield', 'await', 'lambda', 'assert',
  'del', 'with', 'as', 'from', 'import', 'raise', 'except', 'else', 'match', 'case', 'def', 'class',
])

/** 戻り値の型が決まっている組み込み関数 */
const BUILTIN_RETURN_TYPES: Readonly<Record<string, string>> = {
  len: 'int', int: 'int', ord: 'int', hash: 'int', id: 'int',
  str: 'str', input: 'str', chr: 'str', repr: 'str', format: 'str', bin: 'str', hex: 'str', oct: 'str',
  float: 'float', bool: 'bool', list: 'list', dict: 'dict', set: 'set', tuple: 'tuple', sorted: 'list',
  range: 'range', isinstance: 'bool', callable: 'bool', print: 'None',
}

/** 型の注釈として、そのまま CSS の文字列に入れても安全な書き方だけ使う */
const SAFE_ANNOTATION = /^[\w.[\], |]{1,24}$/

function returnAnnotation(tokens: readonly Token[]): string | null {
  const arrow = tokens.findIndex((t) => t.type === 'op' && t.text === '->' && t.depth === 0)
  const last = tokens[tokens.length - 1]
  if (arrow < 0 || last?.text !== ':' || tokens.length - 1 <= arrow + 1) return null
  const text = tokens.slice(arrow + 1, -1).map((t) => t.text).join('')
  return SAFE_ANNOTATION.test(text) ? text : null
}

/** このファイルの `def 名前(...) -> 型:`（注釈のない def は null）と class の名前を集める */
export function collectDeclarations(lines: readonly LogicalLine[]): {
  returns: ReadonlyMap<string, string | null>
  classes: ReadonlySet<string>
} {
  const returns = new Map<string, string | null>()
  const classes = new Set<string>()
  for (const { tokens } of lines) {
    const head = tokens[0]?.text === 'async' ? 1 : 0
    const name = tokens[head + 1]
    if (name?.type !== 'word') continue
    if (tokens[head].text === 'def') {
      const annotation = returnAnnotation(tokens)
      // 同じ名前の def が複数あって型が食い違うなら、決められないので型なし
      returns.set(name.text, returns.has(name.text) && returns.get(name.text) !== annotation ? null : annotation)
    } else if (tokens[head].text === 'class') {
      classes.add(name.text)
    }
  }
  return { returns, classes }
}

/** tokens[open] の `(` に対応する `)` の位置（なければ -1） */
function matchingClose(tokens: readonly Token[], open: number): number {
  let level = 0
  for (let i = open; i < tokens.length; i += 1) {
    const t = tokens[i]
    if (t.type !== 'op') continue
    if (t.text === '(') level += 1
    else if (t.text === ')') {
      level -= 1
      if (level === 0) return i
    }
  }
  return -1
}

/** クラス名の書き方（大文字で始まり、小文字を含む）。import したクラスは中身が見えないので、書き方で判断する */
const CLASS_STYLE_NAME = /^_*[A-Z]\w*[a-z]/

/** tokens[index] が関数の呼び出しかオブジェクトの作成なら、付けるラベル。そうでなければ null */
export function callMark(
  tokens: readonly Token[],
  index: number,
  declared: ReturnType<typeof collectDeclarations>,
): Mark | null {
  const token = tokens[index]
  const open = tokens[index + 1]
  if (token.type !== 'word' || open?.type !== 'op' || open.text !== '(') return null
  if (NOT_A_CALL_NAME.has(token.text)) return null
  const prev = tokens[index - 1]
  if (prev?.type === 'op' && prev.text === '@') return null
  if (prev?.type === 'word' && (prev.text === 'def' || prev.text === 'class')) return null
  const createsObject = declared.classes.has(token.text)
    || (!declared.returns.has(token.text) && CLASS_STYLE_NAME.test(token.text))
  if (createsObject) return CONTEXT_MARKS.newObject
  // メソッドの呼び出しには付けない
  if (prev?.type === 'op' && prev.text === '.') return null
  const close = matchingClose(tokens, index + 1)
  const rest = close < 0 ? [] : tokens.slice(close + 1).filter((t) => t.text !== ';')
  const isStatement = index === (tokens[0]?.text === 'await' ? 1 : 0) && close >= 0 && rest.length === 0
  if (isStatement) return CONTEXT_MARKS.callStatement
  const type = declared.returns.has(token.text)
    ? declared.returns.get(token.text) ?? null
    : (Object.hasOwn(BUILTIN_RETURN_TYPES, token.text) ? BUILTIN_RETURN_TYPES[token.text] : null)
  return callValueMark(type)
}
