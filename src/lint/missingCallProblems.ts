import type { ProblemItem } from '../problems/problemView'
import type { MissingCallWarning } from './result'

// () の付け忘れを、実行ログ上の問題カード（黄色の警告）にする。マーカーと同じ位置を使う純粋関数
export function toMissingCallProblems(warnings: readonly MissingCallWarning[]): ProblemItem[] {
  return warnings.map(w => {
    const call = `「${w.name}()」のように「()」をつけて呼び出`
    const base = {
      severity: 'warning' as const,
      code: '呼び出し',
      line: w.line,
      col: w.col,
      endLine: w.line,
      endCol: w.endCol,
      dismissable: true,
    }
    if (w.kind === 'expr') {
      return {
        ...base,
        title: `「${w.name}」の後ろに「()」がありません。`,
        reason: '関数は「()」をつけて初めて実行されます。名前だけを書くと、関数そのものを指すだけで何も起きません。',
        hint: `${call}してください。`,
      }
    }
    return {
      ...base,
      title: `条件が関数「${w.name}」そのものです。`,
      reason: '関数そのものは常に「真」として扱われるので、条件がいつも成り立ってしまいます。',
      hint: `${call}し、その結果を条件に使ってください。`,
    }
  })
}
