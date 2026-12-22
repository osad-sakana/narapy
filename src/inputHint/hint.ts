// 入力中の行から、いま書くべきものを返す純粋関数（DOM・Monaco には触れない）。
// 行頭からカーソルまでの文字だけを見て、先頭から順に最初に合う規則の文言を使う。
const NAME = '(?:[\\p{L}_][\\p{L}\\p{N}_]*)'
const DOTTED = `(?:${NAME}(?:\\.${NAME})*)`
const TYPE = `(?:${DOTTED}(?:\\[[^\\]]*\\])?)`
const BLOCK_HINT = '「:」で、中身を書き始める'
const TYPE_HINT = '戻り値の型（int・str など）'

type Rule = readonly [RegExp, string]
const rule = (pattern: string, hint: string): Rule => [new RegExp(pattern, 'u'), hint]

/** `def 名前(引数) -> 型:` */
function defRules(): readonly Rule[] {
  const open = `^\\s*def\\s+${NAME}\\s*\\(`
  return [
    rule(`^\\s*def(?:\\s+${NAME}?)?$`, '関数名'),
    rule(`^\\s*def\\s+${NAME}\\s+$`, '「(」で、引数を書き始める'),
    rule(`${open}\\s*${NAME}?$`, '引数の名前。なければ「)」'),
    rule(`${open}[^)]*,\\s*${NAME}?$`, '次の引数の名前。なければ「)」'),
    rule(`${open}(?:[^)]*,)?\\s*${NAME}\\s*:\\s*${TYPE}?$`, '型（省けます。int・str など）'),
    rule(`${open}[^)]*\\)\\s*$`, '戻り値の型があれば「-> 型」、なければ「:」'),
    rule(`${open}[^)]*\\)\\s*->\\s*${TYPE}?$`, TYPE_HINT),
    rule(`${open}[^)]*\\)\\s*->\\s*${TYPE}\\s+$`, BLOCK_HINT),
  ]
}

/** 条件の途中（`and` や `>` で終わる）には出さず、式が終わって空白を打ったときだけ出す */
const OPERATOR_END = '(?<!\\b(?:and|or|not|in|is|if|else)\\s+)'
const CONDITION_END = `(?!.*:).*[^\\s+\\-*/%<>=!&|(,.]\\s+${OPERATOR_END}$`

const RULES: readonly Rule[] = [
  rule(`\\bf(?:"[^"]*|'[^']*)(?<!\\{)\\{[^}"']*$`, '文字の中に入れる式（例: {name}）'),
  ...defRules(),
  rule(`^\\s*class(?:\\s+${NAME}?)?$`, 'クラス名'),
  rule(`^\\s*class\\s+${NAME}\\s+$`, '親クラスがあれば「(親)」、なければ「:」'),
  rule(`^\\s*class\\s+${NAME}\\s*\\(\\s*(?:[^)]*,\\s*)?${NAME}?$`, '親クラスの名前'),
  rule(`^\\s*class\\s+${NAME}\\s*\\([^)]*\\)\\s*$`, BLOCK_HINT),
  rule('^\\s*(?:if|elif|while)\\s*$', '条件（True か False になる式）'),
  rule(`^\\s*(?:if|elif|while)\\s+${CONDITION_END}`, '条件が終わったら「:」'),
  rule(`^\\s*for(?:\\s+${NAME}?)?$`, '変数名（1つずつ入る入れ物）'),
  rule(`^\\s*for\\s+${NAME}\\s+in\\s+$`, '繰り返す対象（range(5)・リストなど）'),
  rule(`^\\s*for\\s+${NAME}\\s+(?:${NAME})?$`, '「in」'),
  rule(`^\\s*for\\s+${NAME}\\s+in\\s+${CONDITION_END}`, BLOCK_HINT),
  rule('^\\s*(?:try|finally|else)\\s*$', BLOCK_HINT),
  rule(`^\\s*except(?:\\s+${NAME}?)?$`, '例外の型（ValueError など）。なければ「:」'),
  rule(`^\\s*except\\s+${DOTTED}\\s+$`, '「as 名前」か「:」'),
  rule('^\\s*with\\s*$', '開くもの（例: open("a.txt")）'),
  rule('^\\s*return\\s*$', '返す値'),
  rule(`^\\s*from\\s+${DOTTED}\\s+import\\s+$`, '使う名前（sqrt など）'),
  rule(`^\\s*from\\s+${DOTTED}\\s+$`, '「import」と、使う名前'),
  rule(`^\\s*(?:import|from)(?:\\s+[\\p{L}\\p{N}_.]*)?$`, 'モジュール名（math など）'),
  rule(`^\\s*${NAME}(?:\\.${NAME})*(?:\\s*:\\s*${TYPE})?\\s*[+\\-*/%]?=\\s*$`, '入れる値（右側を先に計算します）'),
]

/** 行頭からカーソルまでの文字を見て、いま書くべきものを返す。なければ null */
export function inputHint(beforeCursor: string): string | null {
  return RULES.find(([pattern]) => pattern.test(beforeCursor))?.[1] ?? null
}
