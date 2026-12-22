// 入力中の行から、いま書くべきものを返す純粋関数（DOM・Monaco には触れない）。
// 行頭からカーソルまでの文字だけを見て、先頭から順に最初に合う規則の文言を使う。
const NAME = '(?:[\\p{L}_][\\p{L}\\p{N}_]*)'
const DOTTED = `(?:${NAME}(?:\\.${NAME})*)`
const TYPE = `(?:${DOTTED}(?:\\[[^\\]]*\\])?)`
// 全角スペースは Python では構文エラーなので、空白には含めない
const BLOCK_HINT = '「:」で、中身を書き始める'
const TYPE_HINT = '戻り値の型（int・str など）'
const LOOP_NAME = `(?!in\\b)${NAME}`
const FOR_VARS = `(?:${LOOP_NAME}[ \\t]*,[ \\t]*)*${LOOP_NAME}`

// これより長い行は案内の対象外（正規表現の戻りで、入力のたびに固まらないように）
const MAX_HINT_CHARS = 300

type Rule = readonly [RegExp, string]
const rule = (pattern: string, hint: string): Rule => [new RegExp(pattern, 'u'), hint]

/** `def 名前(引数) -> 型:` */
function defRules(): readonly Rule[] {
  const open = `^[ \\t]*def[ \\t]+${NAME}[ \\t]*\\(`
  return [
    rule(`^[ \\t]*def(?:[ \\t]+${NAME}?)?$`, '関数名'),
    rule(`^[ \\t]*def[ \\t]+${NAME}[ \\t]+$`, '「(」で、引数を書き始める'),
    rule(`${open}[ \\t]*${NAME}?$`, '引数の名前。なければ「)」'),
    rule(`${open}[^)]*,[ \\t]*${NAME}?$`, '次の引数の名前。なければ「)」'),
    rule(`${open}(?:[^)]*,)?[ \\t]*${NAME}[ \\t]*:[ \\t]*${TYPE}?$`, '型（省けます。int・str など）'),
    rule(`${open}[^)]*\\)[ \\t]*$`, '戻り値の型があれば「-> 型」、なければ「:」'),
    rule(`${open}[^)]*\\)[ \\t]*->[ \\t]*${TYPE}?$`, TYPE_HINT),
    rule(`${open}[^)]*\\)[ \\t]*->[ \\t]*${TYPE}[ \\t]+$`, BLOCK_HINT),
  ]
}

/** 条件の途中（`and` や `>` で終わる）には出さず、式が終わって空白を打ったときだけ出す */
const OPERATOR_END = '(?<!\\b(?:and|or|not|in|is|if|else)[ \\t]+)'
const CONDITION_END = `(?!.*[:#]).*[^ \\t+\\-*/%<>=!&|(,.][ \\t]+${OPERATOR_END}$`

/** 予約語や `=` のすぐ後ろは、まず半角スペース。空白を打つ前は、そう案内する */
const spaceThen = (next: string): string => `スペースと、${next}`
const BARE_ASSIGN = `^[ \\t]*${NAME}(?:\\.${NAME})*(?:[ \\t]*:[ \\t]*${TYPE})?[ \\t]*[+\\-*/%]?=$`
const SPACE_RULES: readonly Rule[] = [
  rule('^[ \\t]*def$', spaceThen('関数名')),
  rule('^[ \\t]*class$', spaceThen('クラス名')),
  rule('^[ \\t]*(?:if|elif|while)$', spaceThen('条件（True か False になる式）')),
  rule('^[ \\t]*for$', spaceThen('変数名（1つずつ入る入れ物）')),
  rule(`^[ \\t]*for[ \\t]+${FOR_VARS}[ \\t]+in$`, spaceThen('繰り返す対象（range(5)・リストなど）')),
  rule('^[ \\t]*with$', spaceThen('開くもの（例: open("a.txt")）')),
  rule('^[ \\t]*return$', spaceThen('返す値')),
  rule('^[ \\t]*(?:import|from)$', spaceThen('モジュール名（math など）')),
  rule(`^[ \\t]*from[ \\t]+${DOTTED}[ \\t]+import$`, spaceThen('使う名前（sqrt など）')),
  rule('^[ \\t]*except$', `「:」か、${spaceThen('例外の型（ValueError など）')}`),
  rule(`^[ \\t]*def[ \\t]+${NAME}[ \\t]*\\([^)]*\\)[ \\t]*->$`, spaceThen('戻り値の型（int・str など）')),
  rule(BARE_ASSIGN, spaceThen('入れる値（右側を先に計算します）')),
]

const RULES: readonly Rule[] = [
  rule(`^(?:[^#"']|"[^"]*"|'[^']*')*?(?<![\\p{L}\\p{N}_])(?:[rR]?[fF]|[fF][rR])(?:"[^"]*|'[^']*)(?<!\\{)\\{[^{}"']*$`, '文字の中に入れる式（例: {name}）'),
  ...SPACE_RULES,
  ...defRules(),
  rule(`^[ \\t]*class(?:[ \\t]+${NAME}?)?$`, 'クラス名'),
  rule(`^[ \\t]*class[ \\t]+${NAME}[ \\t]+$`, '親クラスがあれば「(親)」、なければ「:」'),
  rule(`^[ \\t]*class[ \\t]+${NAME}[ \\t]*\\([ \\t]*(?:[^)]*,[ \\t]*)?${NAME}?$`, '親クラスの名前'),
  rule(`^[ \\t]*class[ \\t]+${NAME}[ \\t]*\\([^)]*\\)[ \\t]*$`, BLOCK_HINT),
  rule('^[ \\t]*(?:if|elif|while)[ \\t]*$', '条件（True か False になる式）'),
  rule(`^[ \\t]*(?:if|elif|while)[ \\t]+${CONDITION_END}`, '条件が終わったら「:」'),
  rule(`^[ \\t]*for(?:[ \\t]+(?:${NAME}[ \\t]*,[ \\t]*)*${NAME}?)?$`, '変数名（1つずつ入る入れ物）'),
  rule(`^[ \\t]*for[ \\t]+${FOR_VARS}[ \\t]+in[ \\t]+$`, '繰り返す対象（range(5)・リストなど）'),
  rule(`^[ \\t]*for[ \\t]+${FOR_VARS}[ \\t]+(?:${NAME})?$`, '「in」'),
  rule(`^[ \\t]*for[ \\t]+${FOR_VARS}[ \\t]+in[ \\t]+${CONDITION_END}`, BLOCK_HINT),
  rule('^[ \\t]*(?:try|finally|else)[ \\t]*$', BLOCK_HINT),
  rule(`^[ \\t]*except(?:[ \\t]+${NAME}?)?$`, '例外の型（ValueError など）。なければ「:」'),
  rule(`^[ \\t]*except[ \\t]+${DOTTED}[ \\t]+$`, '「as 名前」か「:」'),
  rule('^[ \\t]*with[ \\t]*$', '開くもの（例: open("a.txt")）'),
  rule('^[ \\t]*return[ \\t]*$', '返す値'),
  rule(`^[ \\t]*from[ \\t]+${DOTTED}[ \\t]+import[ \\t]+$`, '使う名前（sqrt など）'),
  rule(`^[ \\t]*from[ \\t]+${DOTTED}[ \\t]+$`, '「import」と、使う名前'),
  rule(`^[ \\t]*(?:import|from)(?:[ \\t]+[\\p{L}\\p{N}_.]*)?$`, 'モジュール名（math など）'),
  rule(`^[ \\t]*${NAME}(?:\\.${NAME})*(?:[ \\t]*:[ \\t]*${TYPE})?[ \\t]*[+\\-*/%]?=[ \\t]*$`, '入れる値（右側を先に計算します）'),
]

/** 行頭からカーソルまでの文字を見て、いま書くべきものを返す。なければ null */
export function inputHint(beforeCursor: string): string | null {
  if (beforeCursor.length > MAX_HINT_CHARS) return null
  return RULES.find(([pattern]) => pattern.test(beforeCursor))?.[1] ?? null
}
