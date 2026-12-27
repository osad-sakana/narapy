// 字下げの間違いで def が別の場所にあるときの文言
import type { Diagnostic } from './diagnoseResult'

export interface MisplacedDescription {
  readonly description: string
  readonly reason: string
  readonly hint: string
  // 抜粋に一緒に出す行（そろえる相手の def や class）
  readonly reference: number
  readonly showIndent: true
  // 実行時エラーのメッセージがこれを含めば、同じ原因として扱う
  readonly runtimeMatch: string
}

export function describeMisplacedDef(d: Diagnostic): MisplacedDescription {
  const { name = '', className = '', parentName = '', parentLine = 1, useLine = 1, expectedIndent = 0, line } = d
  const base = { reference: parentLine, showIndent: true } as const
  const used = `（${useLine}行目で使っています）`
  if (d.place === 'in_function') {
    return {
      ...base,
      description: `「${name}」は関数「${parentName}」の中にあるので、外からは使えません${used}。`,
      reason: `${line}行目の「def ${name}」は字下げされていて、「${parentName}」の中だけで使える関数になっています。`,
      hint: `外からも使うなら、「${name}」全体の字下げを「${parentName}」の def とそろえて ${expectedIndent} 個にします。`,
      runtimeMatch: `name '${name}' is not defined`,
    }
  }
  const outside = d.place === 'outside_class'
  const isInit = name === '__init__'
  return {
    ...base,
    description: isInit
      ? `「${className}」の「__init__」が、メソッドになっていません${used}。`
      : `「${className}」に「${name}」というメソッドがありません${used}。`,
    reason: outside
      ? `${line}行目の「def ${name}」は字下げが浅く、クラス「${className}」の外の関数になっています。`
      : `${line}行目の「def ${name}」は字下げが深く、「${parentName}」の中の関数になっています。`,
    hint: `「${name}」全体の字下げを、クラスのほかの def とそろえて ${expectedIndent} 個にします。`,
    runtimeMatch: isInit ? `${className}() takes no arguments` : `'${className}' object has no attribute '${name}'`,
  }
}
