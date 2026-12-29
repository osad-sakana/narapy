import type { Diagnostic } from '../lint/diagnoseResult'
import type { Described } from './describeRule'

type Params = Readonly<Record<string, string>>

// input() の結果が文字列だという話は、文字列が関わるときだけする
const inputNote = (...types: string[]): string => (types.includes('str') ? 'input() の結果は文字列です。' : '')

function rangeHint(type: string): string {
  if (type === 'str' || type === 'float') return '「int(...)」で整数にしてから渡してください。'
  if (type === 'NoneType') return 'None になっている変数に、整数が入るように直してください。'
  return `要素の数だけ繰り返すなら「range(len(...))」、要素を順に使うなら「for x in 名前:」と書いてください。`
}

const ERRORS: Record<string, (p: Params) => Described> = {
  zero_division: () => ({
    description: '0 で割っています。',
    reason: '数は 0 で割れません。',
    hint: '割る数が 0 にならないようにしてください。',
  }),
  type_operation: p => ({
    description: `${p.left} と ${p.right} は、「${p.op}」で計算できません。`,
    reason: '型の違う値どうしは、そのままでは計算できません。',
    hint: `「int(...)」や「str(...)」で型をそろえてください。${inputNote(p.left, p.right)}`,
  }),
  type_compare: p => ({
    description: `${p.left} と ${p.right} は、「${p.op}」で比べられません。`,
    reason: '大小を比べられるのは、同じ種類の値どうしです。',
    hint: p.left === 'str' || p.right === 'str'
      ? `「int(...)」などで型をそろえてください。${inputNote(p.left, p.right)}`
      : '比べる前に、両方が数や文字列になっているか確かめてください。',
  }),
  index: p => ({
    description: `添字 ${p.index} は範囲の外です（長さは ${p.length}）。`,
    reason: '添字は 0 から「長さ - 1」までです。',
    hint: '添字を範囲の中の数にしてください。',
  }),
  key: p => ({
    description: `キー ${p.key} は、この dict にありません。`,
    reason: '無いキーを読むとエラーになります。',
    hint: 'キーの綴りを確かめるか、「get()」を使ってください。',
  }),
  conversion: p => ({
    description: `${p.value} は、${p.func}() で数に変換できません。`,
    reason: '数の形をした文字列だけが変換できます。',
    hint: '数字だけの文字列を渡してください。',
  }),
  attribute: p => ({
    description: `${p.type} には「${p.attr}」がありません。`,
    reason: '使えるメソッドは、値の型ごとに決まっています。',
    hint: '値の型と、メソッドの名前を確かめてください。',
  }),
  not_callable: p => ({
    description: `「${p.name}」は ${p.type} の値なので、呼び出せません。`,
    reason: '「()」で呼び出せるのは、関数やクラスだけです。',
    hint: '「()」を外すか、関数と違う名前を変数に使ってください。',
  }),
  not_iterable: p => ({
    description: `${p.type} の値は、for で繰り返せません。`,
    reason: 'for で繰り返せるのは、list や文字列、range() などです。',
    hint: '回数を決めて繰り返すなら「range(回数)」と書いてください。',
  }),
  range_type: p => ({
    description: `range() には、${p.type} を渡せません。`,
    reason: `range() に渡せるのは整数だけです。${inputNote(p.type)}`,
    hint: rangeHint(p.type),
  }),
  unpack: p => ({
    description: `左の名前は ${p.expected} 個${p.atLeast === 'yes' ? '以上' : ''}必要ですが、右の値は ${p.actual} 個です。`,
    reason: '「a, b = ...」は、左の名前と右の値の個数をそろえる必要があります。',
    hint: '左の名前の数か、右の値の数を合わせてください。',
  }),
  unbound: p => ({
    description: `「${p.name}」は、この関数の中で代入する前に使われています。`,
    reason: '関数の中で代入する名前は、その関数だけの新しい変数になります。',
    hint: '値を引数で受け取り、「return」で返してください。',
  }),
}

export function describeRuntime(d: Diagnostic): Described {
  const build = ERRORS[d.code ?? '']
  if (!build) return { description: '実行するとエラーになります。' }
  return build(d.params ?? {})
}
