// 「なぜそうなるのか」の説明。errorTranslator の description（何が）・hint（どう直す）と
// 組み合わせて、エラーを 何が／なぜ／どう直す の 3 段で見せるために使う。
// 載っていないエラーは null（カードは 原因 の段を出さない）
interface ReasonRule {
  readonly pattern: RegExp
  readonly reason: string
}

const REASONS: Record<string, readonly ReasonRule[]> = {
  SyntaxError: [
    { pattern: /expected ':'/, reason: 'if・for・while・def などは、行の最後のコロン（:）で「ここから中身が始まります」と Python に伝える決まりだからです。' },
    { pattern: /'[(\[{]' was never closed/, reason: '開いた括弧は、必ず同じ種類の括弧で閉じる決まりです。閉じ忘れると、Python は式がどこで終わるのか分からなくなります。' },
    { pattern: /unmatched '[)\]}]'/, reason: '閉じ括弧は、対応する開き括弧があって初めて使えます。数が合っていないようです。' },
    { pattern: /unterminated (triple-quoted )?string literal|EOL while scanning|EOF while scanning/, reason: '文字列は、始めの引用符と同じ引用符で閉じる必要があります。閉じていないと、その先の行まで全部が文字列として扱われてしまいます。' },
    { pattern: /Maybe you meant '==' or ':=' instead of '='|cannot assign to (True|False|None) here/, reason: '「=」は値を入れる（代入する）記号で、「等しいか調べる」には「==」を使います。条件の中では「==」が必要です。' },
    { pattern: /cannot assign to (attribute|subscript) here/, reason: '「=」は値を入れる記号で、「等しいか調べる」には「==」を使います。' },
    { pattern: /cannot assign to (?!True|False|None|__debug__)|illegal expression for augmented assignment/, reason: '「=」は、左に書いた名前に右の値を入れる記号です。左には値の入れ先を書く決まりです。' },
    { pattern: /closing parenthesis .+ does not match/, reason: '開いた括弧は、必ず同じ種類の括弧で閉じる決まりです。' },
    { pattern: /invalid decimal literal/, reason: 'Python は数字で始まる部分を数として読むので、後ろに文字が続くと読み取れません。' },
    { pattern: /Perhaps you forgot a comma/, reason: '値や引数を並べるときは、カンマ（,）で区切る決まりです。' },
    { pattern: /invalid character|invalid non-printable character/, reason: 'Python のコードでは、記号や空白に半角を使う決まりです。見た目が似ている全角文字は別の文字として扱われます。' },
    { pattern: /Missing parentheses in call to 'print'/, reason: 'print は関数なので、呼び出すときは括弧 () で値を渡す決まりです。' },
    { pattern: /'(return|break|continue)' (outside|not properly in)/, reason: 'return は関数の中、break と continue はループの中でしか意味を持たないからです。' },
    { pattern: /invalid syntax/, reason: 'Python が読み取れない書き方になっています。エラーの位置の少し前に原因があることも多いです。' },
  ],
  IndentationError: [
    { pattern: /expected an indented block/, reason: 'Python は字下げ（インデント）で「どこまでがこのブロックの中身か」を判断します。コロンの次の行は字下げが必要です。' },
    { pattern: /unexpected indent/, reason: '字下げは、if や for などのブロックの中でだけ使えます。ブロックの外で字下げすると、Python は意味を判断できません。' },
    { pattern: /unindent does not match/, reason: '同じブロックの行は、字下げの深さをそろえる決まりです。' },
  ],
  TabError: [
    { pattern: /inconsistent use of tabs and spaces/, reason: 'タブとスペースは見た目が同じでも別の文字で、混ざると字下げの深さを正しく判断できません。' },
  ],
  NameError: [
    { pattern: /name '\w+' is not defined/, reason: 'Python は上から順に実行するので、定義する前に使った名前は「知らない名前」として扱われます。' },
  ],
  ZeroDivisionError: [
    { pattern: /division by zero|modulo by zero|divide by zero|float modulo$|float divmod|raised to a negative power/, reason: '0 で割る計算は、数学と同じくできないからです。' },
  ],
  IndexError: [
    { pattern: /index out of range/, reason: '番号（インデックス）は 0 から数え、要素の数より大きい番号の場所には何も入っていません。' },
  ],
  KeyError: [
    { pattern: /pop from an empty set|popitem\(\): dictionary is empty/, reason: '取り出す要素が 1 つもないからです。' },
    { pattern: /.*/, reason: '辞書に、その名前のキーが入っていません。' },
  ],
}

// 前後が __ の名前（__init__ など）
const DUNDER_NAME = /^__(?=.*[^_])[\p{L}\p{N}_]+__$/u

export function defWithoutSpaceReason(name: string): string {
  const base = `「def」の後の半角スペースは、「def」と関数の名前を区切る印です。くっつけると Python は「def${name}」という 1 つの名前として読むので、関数の定義になりません。`
  if (!DUNDER_NAME.test(name)) return base
  return `${base}なお、「${name}」のように「__」（アンダースコア 2 つ）で前後を囲んだ名前は、Python が用意した特別な名前です。`
}

export function findErrorReason(errorType: string, message: string): string | null {
  const rule = REASONS[errorType]?.find(r => r.pattern.test(message))
  return rule?.reason ?? null
}
