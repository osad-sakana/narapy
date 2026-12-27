/**
 * チップの種類と、構文の意味を日本語に訳したラベル。
 * Kururi と同じ働きの語は、同じ言い方にそろえている。
 */
export type ChipKind =
  | 'var' | 'function' | 'class' | 'branch' | 'loop' | 'logic' | 'compare' | 'assign' | 'bracket'
  | 'error' | 'module' | 'flow' | 'arith'

export interface Chip {
  readonly line: number
  /** 1 始まり。Monaco の Range にそのまま渡せる */
  readonly startColumn: number
  readonly endColumn: number
  readonly kind: ChipKind
  /** チップの上に常に出す日本語。かっこなど、出さないものは空文字 */
  readonly label: string
  /** 空の () [] {} のように、隣のチップと 1 つの帯に見せるときの、左側（start）か右側（end） */
  readonly join?: 'start' | 'end'
  /** 構文ではない注記（関数の呼び出し）。下地のチップは付けず、ラベルと下線だけ出す */
  readonly note?: true
}

export interface Mark {
  readonly kind: ChipKind
  readonly label: string
}

const mark = (kind: ChipKind, label: string): Mark => ({ kind, label })

/** 値として使う関数呼び出し。型が分かるときだけ (型) を付ける */
export function callValueMark(type: string | null): Mark {
  return mark('function', type === null ? '関数を実行し、戻り値を得る' : `関数を実行し、戻り値を得る(${type})`)
}

/** 書き方によらず、語だけで決まるもの */
export const WORD_MARKS: Readonly<Record<string, Mark>> = {
  global: mark('var', 'グローバル変数を使う'),
  nonlocal: mark('var', '外側の変数を使う'),
  del: mark('var', '変数を削除'),
  def: mark('function', '関数を作る'),
  return: mark('function', '呼び出し元に返す'),
  lambda: mark('function', '名前なしの関数を作る'),
  class: mark('class', 'クラスを作る'),
  pass: mark('branch', '何もしない'),
  while: mark('loop', '条件で繰り返す'),
  break: mark('loop', 'ループを抜ける'),
  continue: mark('loop', '次の回へ'),
  and: mark('logic', 'かつ'),
  or: mark('logic', 'または'),
  not: mark('logic', 'ではない'),
  try: mark('error', '試す'),
  except: mark('error', 'エラーなら'),
  finally: mark('error', '必ず実行'),
  raise: mark('error', 'エラーを出す'),
  assert: mark('error', '確かめる'),
  import: mark('module', 'モジュールを読み込む'),
  with: mark('flow', '後始末つきで使う'),
  await: mark('flow', '待つ'),
  async: mark('flow', '非同期'),
  elif: mark('branch', 'でなくて、もし'),
}

/** 書き方（前後の語・行の頭）で呼び名が変わるもの */
export const CONTEXT_MARKS = {
  if: mark('branch', 'もし'),
  ifTernary: mark('branch', 'なら'),
  ifFilter: mark('branch', '絞り込む'),
  ifGuard: mark('branch', 'ただし'),
  else: mark('branch', 'でなければ'),
  elseLoop: mark('loop', '最後まで回ったら'),
  elseTry: mark('error', 'エラーがなければ'),
  forIn: mark('loop', 'リストで繰り返す'),
  forTimes: mark('loop', '回数で繰り返す'),
  inFor: mark('loop', ''),
  inMember: mark('compare', '含まれる'),
  notIn: mark('compare', '含まれない'),
  is: mark('compare', '同じ物'),
  isNot: mark('compare', '同じ物でない'),
  asImport: mark('module', '別名'),
  asWith: mark('flow', 'として使う'),
  asExcept: mark('error', 'として受け取る'),
  asCase: mark('branch', 'として受け取る'),
  from: mark('module', '次から'),
  fromRaise: mark('error', '原因は'),
  yield: mark('flow', '1つずつ返す'),
  yieldFrom: mark('flow', '中身を順に返す'),
  match: mark('branch', '場合分け'),
  case: mark('branch', '当てはまれば'),
  self: mark('class', '自分自身'),
  cls: mark('class', 'このクラス'),
  init: mark('class', 'コンストラクタ'),
  decorator: mark('function', '関数に機能を足す'),
  matmul: mark('arith', '行列積'),
  caseOr: mark('logic', 'または'),
  collect: mark('arith', 'まとめる'),
  spread: mark('arith', '展開'),
  assign: mark('assign', '代入'),
  argument: mark('assign', '引数に指定'),
  default: mark('assign', 'なければこの値'),
  callStatement: mark('function', '関数を実行'),
  newObject: mark('class', 'オブジェクトを作る'),
  bracket: mark('bracket', ''),
} as const satisfies Record<string, Mark>

/** 記号のラベル（代入・比較・演算） */
export const OPERATOR_MARKS: Readonly<Record<string, Mark>> = {
  '->': mark('assign', '返す型'),
  ':=': mark('assign', '式の中で代入'),
  '+=': mark('assign', '足して代入'),
  '-=': mark('assign', '引いて代入'),
  '*=': mark('assign', '掛けて代入'),
  '/=': mark('assign', '割って代入'),
  '//=': mark('assign', '切り捨て割って代入'),
  '%=': mark('assign', '余りを代入'),
  '**=': mark('assign', 'べき乗して代入'),
  '@=': mark('assign', '行列積を代入'),
  '&=': mark('assign', 'ビット積を代入'),
  '|=': mark('assign', 'ビット和を代入'),
  '^=': mark('assign', 'XORを代入'),
  '<<=': mark('assign', '左シフトして代入'),
  '>>=': mark('assign', '右シフトして代入'),
  '==': mark('compare', '等しい'),
  '!=': mark('compare', '等しくない'),
  '<': mark('compare', '未満'),
  '<=': mark('compare', '以下'),
  '>': mark('compare', '超'),
  '>=': mark('compare', '以上'),
  '//': mark('arith', '切り捨て割り算'),
  '%': mark('arith', '割った余り'),
  '**': mark('arith', 'べき乗'),
  '&': mark('arith', 'ビット積'),
  '|': mark('arith', 'ビット和'),
  '^': mark('arith', 'XOR'),
  '<<': mark('arith', '左シフト'),
  '>>': mark('arith', '右シフト'),
  '~': mark('arith', '反転'),
}

/** チップの上に出す呼び名すべて（ラベルごとの CSS クラスを作るのに使う） */
export const CHIP_LABELS: readonly string[] = [
  ...new Set(
    [
      ...Object.values(WORD_MARKS),
      ...Object.values(CONTEXT_MARKS),
      ...Object.values(OPERATOR_MARKS),
      callValueMark(null),
    ]
      .map((entry) => entry.label)
      .filter((label) => label !== ''),
  ),
]
