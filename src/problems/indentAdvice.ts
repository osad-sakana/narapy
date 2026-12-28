// 字下げのエラーを、個数とそろえる相手の行で説明する
import type { Advice, SyntaxErrorInfo } from './syntaxAdvice'
import { splitLogicalLines } from '../indentViz/logicalLines'

const STEP = 4

interface Row {
  readonly no: number
  readonly width: number
}

const indentOf = (line: string): string => line.match(/^[ \t]*/)?.[0] ?? ''

// line 行目より上の、文の先頭行（下から順）。コメントや、複数行の文の途中の行は含めない
function rowsAbove(lines: readonly string[], line: number): readonly Row[] {
  return splitLogicalLines(lines.slice(0, line - 1).join('\n'))
    .map(statement => ({ no: statement.line, width: statement.indent }))
    .reverse()
}

function emptyBlock(info: SyntaxErrorInfo): Advice | null {
  const opener = Number(info.msg.match(/on line (\d+)$/)?.[1])
  const openerText = info.lines[opener - 1]
  if (openerText === undefined) return null
  const required = indentOf(openerText).length + STEP
  const current = info.lines[info.line - 1]
  const hasBody = info.line !== opener && current.trim() !== '' && !current.trim().startsWith('#')
  return {
    description: `${opener}行目の中身が、字下げされていません。`,
    reason: 'Python は字下げで「どこまでが中身か」を判断します。行の最後が「:」なら、次の行は字下げが必要です。',
    hint: hasBody
      ? `${info.line}行目の字下げは ${indentOf(current).length} 個です。${opener}行目の中身にするには ${required} 個にします。`
      : `${opener}行目の次の行に、字下げを ${required} 個入れて中身を書きます。`,
    reference: opener,
    showIndent: true,
  }
}

function extraIndent(info: SyntaxErrorInfo): Advice | null {
  const above = rowsAbove(info.lines, info.line)[0]
  if (!above) return null
  const current = indentOf(info.lines[info.line - 1]).length
  return {
    description: `${info.line}行目の字下げが、深すぎます。`,
    reason: '字下げを深くできるのは、「:」で終わる行の次だけです。',
    hint: `${info.line}行目の字下げは ${current} 個です。${above.no}行目にそろえて ${above.width} 個にします。`,
    reference: above.no,
    showIndent: true,
  }
}

function mismatch(info: SyntaxErrorInfo): Advice | null {
  // 下から見て、浅くなっていく行が、戻れる深さ
  const levels = rowsAbove(info.lines, info.line).reduce<readonly Row[]>(
    (found, row) => (found.length === 0 || row.width < found[found.length - 1].width ? [...found, row] : found),
    [],
  )
  const current = indentOf(info.lines[info.line - 1]).length
  const outer = levels.find(row => row.width < current)
  const inner = [...levels].reverse().find(row => row.width > current)
  const choices = [
    outer && `${outer.no}行目と同じ ${outer.width} 個（外側）`,
    inner && `${inner.no}行目と同じ ${inner.width} 個（内側）`,
  ].filter(Boolean)
  if (choices.length === 0) return null
  return {
    description: `${info.line}行目の字下げの深さが、どの行ともそろっていません。`,
    reason: '同じまとまりの行は、字下げの数をそろえる決まりです。どこにそろえるかで、動きが変わります。',
    hint: `${info.line}行目の字下げは ${current} 個です。そろえられるのは、${choices.join('か、')}です。`,
    reference: (outer ?? inner)?.no,
    showIndent: true,
  }
}

const TABS: Advice = {
  description: '字下げに、タブと空白が混ざっています。',
  reason: 'タブと空白は見た目が似ていても別の文字なので、深さを正しく比べられません。',
  hint: '抜粋の「→」がタブ、「·」が空白です。「→」を消して、空白 4 個に書き直します。',
  showIndent: true,
}

export function indentAdvice(info: SyntaxErrorInfo): Advice | null {
  if (info.errorType === 'TabError') return TABS
  if (info.errorType !== 'IndentationError') return null
  // タブがあると個数で説明できないので、記号で見せるだけにする
  if (info.lines.slice(0, info.line).some(line => indentOf(line).includes('\t'))) return TABS
  if (info.msg.startsWith('expected an indented block')) return emptyBlock(info)
  if (info.msg === 'unexpected indent') return extraIndent(info)
  if (info.msg.startsWith('unindent does not match')) return mismatch(info)
  return null
}
