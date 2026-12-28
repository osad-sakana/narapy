// Python の例外の種類ごとの翻訳ルール。上から順に調べ、最初に当たったものを使う

// Python の型名を日本語に
function jpType(pyType: string): string {
  const map: Record<string, string> = {
    str: '文字列（str）',
    int: '整数（int）',
    float: '小数（float）',
    bool: '真偽値（bool）',
    list: 'リスト（list）',
    tuple: 'タプル（tuple）',
    dict: '辞書（dict）',
    set: '集合（set）',
    NoneType: 'None',
    function: '関数',
    type: 'クラス',
  }
  return map[pyType] ?? `${pyType}`
}

// 代入・削除できないものの呼び名（Python のメッセージの語 → 日本語）
const TARGETS: Record<string, string> = {
  literal: '数や文字列そのもの',
  'function call': '関数の呼び出し',
  expression: '計算の式',
  comparison: '比較の式',
  'conditional expression': '条件式',
  'dict literal': '辞書そのもの',
  'f-string expression': 'f 文字列',
  ellipsis: '「...」',
  'yield expression': 'yield の式',
  'await expression': 'await の式',
  lambda: 'lambda',
  'list comprehension': 'リスト内包表記',
  'generator expression': 'ジェネレータ式',
  'set display': '集合そのもの',
  'named expression': '「:=」の式',
  'set comprehension': '集合内包表記',
  'dict comprehension': '辞書内包表記',
  tuple: 'タプル',
  list: 'リスト',
}

const jpTarget = (target: string): string => TARGETS[target] ?? target

function integerHint(type: string): string {
  if (type === 'str' || type === 'float') return `range() などには整数のみ渡せます。int() で変換してください。`
  if (type === 'NoneType') return `None になっている変数に、整数が入るように直してください。`
  return `range() などには整数のみ渡せます。要素の数が必要なら len() を使ってください。`
}

const ARGUMENT_HINT = '関数の定義と呼び出し箇所で、引数の数が合っているか確認してください。'

interface Rule {
  pattern: RegExp
  description: (...groups: string[]) => string
  hint?: (...groups: string[]) => string
  // メッセージ全体をそのまま日本語テンプレに埋め込むだけの総括ルールに付ける。
  // ヒットしても「翻訳ルールが実際に効いた」とは言えないため matched: false 扱いにする
  generic?: true
}

export const RULES: Record<string, Rule[]> = {
  TypeError: [
    {
      pattern: /(list|tuple|string) indices must be integers(?: or slices)?, not '?(\w+)'?/,
      description: (kind, t) =>
        `${jpType(kind === 'string' ? 'str' : kind)} の [ ] の中には整数を指定します。${jpType(t)} は使えません。`,
      hint: (_kind, t) =>
        t === 'str'
          ? `番号は 0, 1, 2… の整数です。input() の結果は int() で整数に変換してください。`
          : `番号は 0, 1, 2… の整数です。[ ] の中の値を確かめてください。`,
    },
    {
      pattern: /unhashable type: '(\w+)'/,
      description: (t) => `${jpType(t)} は、辞書のキーや集合の要素にできません。`,
      hint: () => `中身を変えられる値はキーにできません。リストなら tuple() でタプルに変えてください。`,
    },
    {
      pattern: /got an unexpected keyword argument '(\w+)'/,
      description: (name) => `この関数に「${name}」という名前の引数はありません。`,
      hint: () => `def の ( ) に書いた引数の名前と、綴りが合っているか確認してください。`,
    },
    {
      pattern: /'(\w+)' is an invalid keyword argument for (\w+)\(\)/,
      description: (name, func) => `${func}() に「${name}」という名前の引数はありません。`,
      hint: () => `引数の名前の綴りを確認してください。`,
    },
    {
      pattern: /got multiple values for argument '(\w+)'/,
      description: (name) => `引数「${name}」に、値が 2 回渡されています。`,
      hint: (name) => `順番で渡した値と「${name}=」で渡した値の、どちらか一方にしてください。`,
    },
    {
      pattern: /takes from (\d+) to (\d+) positional arguments but (\d+) (?:was|were) given/,
      description: (min, max, given) => `関数は引数を ${min}〜${max} 個受け取りますが、${given} 個渡されました。`,
      hint: () => ARGUMENT_HINT,
    },
    {
      pattern: /missing (\d+) required keyword-only arguments?: (.+)/,
      description: (count, names) => `名前を付けて渡す引数が ${count} 個足りません（${names}）。`,
      hint: () => `「名前=値」の形で渡してください。`,
    },
    {
      pattern: /takes exactly one argument \((\d+) given\)/,
      description: (given) => `この関数は引数を 1 個受け取りますが、${given} 個渡されました。`,
      hint: () => ARGUMENT_HINT,
    },
    {
      pattern: /(?:takes|expected) at most (\d+) arguments?(?: \(|, got )(\d+)/,
      description: (max, given) => `引数は ${max} 個までですが、${given} 個渡されました。`,
      hint: () => ARGUMENT_HINT,
    },
    {
      pattern: /(?:takes|expected) at least (\d+) arguments?(?: \(|, got )(\d+)/,
      description: (min, given) => `引数が足りません。${min} 個以上必要ですが、${given} 個しかありません。`,
      hint: () => ARGUMENT_HINT,
    },
    {
      pattern: /\(\) takes no arguments/,
      description: () => `これは引数を受け取りません。`,
      hint: () => `( ) の中を空にするか、クラスなら __init__ に引数を足してください。`,
    },
    {
      // 「クラス名.メソッド名()」の形。関数の中の関数（<locals>.）は当たらない
      pattern: /\w\.\w+\(\) takes (\d+) positional arguments? but (\d+) (?:was|were) given/,
      description: (expected, actual) => `メソッドは引数を ${expected} 個受け取りますが、${actual} 個渡されました。`,
      hint: () =>
        `ふつうのメソッドなら、この数には self も入ります（「.」の前のオブジェクトが 1 個目です）。\ndef の ( ) の最初に self があるか確認してください。`,
    },
    {
      pattern: /'([<>]=?)' not supported between instances of '(\w+)' and '(\w+)'/,
      description: (op: string, left: string, right: string) => `${left} と ${right} は、「${op}」で比べられません。`,
      hint: (_op: string, left: string, right: string) =>
        left === 'str' || right === 'str'
          ? `「int(...)」などで型をそろえてください。input() の結果は文字列です。`
          : `比べる前に、両方が数や文字列になっているか確かめてください。`,
    },
    {
      pattern: /can only concatenate str \(not "(\w+)"\) to str/,
      description: (t) => `文字列に ${jpType(t)} を「+」でつなごうとしました。`,
      hint: (t) => `${jpType(t)} を str() で文字列に変換してください。\n例: "点数: " + str(score)`,
    },
    {
      pattern: /can only concatenate (\w+) \(not "(\w+)"\) to \1/,
      description: (a, b) => `${jpType(a)} に ${jpType(b)} を「+」でつなごうとしました。`,
      hint: () => `同じ型どうしでのみ「+」で結合できます。`,
    },
    {
      pattern: /unsupported operand type\(s\) for (.+): '(\w+)' and '(\w+)'/,
      description: (op, a, b) => `${jpType(a)} と ${jpType(b)} の間で「${op.trim()}」演算はできません。`,
      hint: () => `int() や float() で数値に変換するか、str() で文字列に変換してから演算してください。`,
    },
    {
      pattern: /'(\w+)' object is not iterable/,
      description: (t) => `${jpType(t)} は繰り返し（for ループや list() など）に使えません。`,
      hint: () => `for ループにはリストや range() などを使ってください。`,
    },
    {
      pattern: /'(\w+)' object is not subscriptable/,
      description: (t) => `${jpType(t)} は [ ] でインデックスアクセスできません。`,
    },
    {
      pattern: /'(\w+)' object cannot be interpreted as an integer/,
      description: (t) => `${jpType(t)} を整数として使おうとしました。`,
      hint: (t) => integerHint(t),
    },
    {
      pattern: /object of type '(\w+)' has no len\(\)/,
      description: (t) => `${jpType(t)} には len() が使えません。`,
    },
    {
      pattern: /'(\w+)' object is not callable/,
      description: (t) => `${jpType(t)} は関数ではないため、呼び出せません。`,
      hint: () => `変数名と関数名が重複していないか確認してください。`,
    },
    {
      pattern: /\w+\(\) missing (\d+) required positional arguments?: (.+)/,
      description: (count, names) => `関数の呼び出しに必要な引数が ${count} 個足りません（${names}）。`,
      hint: () => `関数を呼び出すときは、定義されているすべての引数を渡す必要があります。`,
    },
    {
      pattern: /\w+\(\) takes (\d+) positional arguments? but (\d+) (?:was|were) given/,
      description: (expected, actual) => `関数は引数を ${expected} 個受け取りますが、${actual} 個渡されました。`,
      hint: () => `関数の定義と呼び出し箇所で、引数の数が合っているか確認してください。`,
    },
    {
      pattern: /'(\w+)' object does not support item assignment/,
      description: (t) => `${jpType(t)} には [ ] を使った代入ができません。`,
      hint: () => `文字列やタプルは変更できません（イミュータブル）。リストに変換するか、新しい値を作り直してください。`,
    },
    {
      pattern: /not all arguments converted during string formatting/,
      description: () =>
        `文字列（str）に「%」を使ったため、「%」の左側が書式指定文字列として扱われ、右側の値の個数が合いませんでした。`,
      hint: () =>
        `余りを求めたい場合は int() で数値に変換してください。\n例: (int(a) + int(b)) % 2\n書式指定のつもりの場合は、"%s" などのプレースホルダの数と渡す値の数を合わせてください。`,
    },
  ],

  NameError: [
    {
      pattern: /name '(\w+)' is not defined\. Did you mean: '(\w+)'\?/,
      description: (name) => `変数・関数 "${name}" が定義されていません。`,
      hint: (_name, suggestion) =>
        `もしかして "${suggestion}" の間違いではありませんか？\nスペルミスがないか確認してください。`,
    },
    {
      pattern: /name '(\w+)' is not defined/,
      description: (name) => `変数・関数 "${name}" が定義されていません。`,
      hint: (name) => `スペルミスがないか確認してください。使う前に "${name} = ..." で定義が必要です。`,
    },
  ],

  ZeroDivisionError: [
    {
      pattern: /division by zero|modulo by zero|float modulo$|float divmod|raised to a negative power/,
      description: () => `0 で割り算しようとしました。`,
      hint: () => `割る数が 0 になっていないか確認してください。`,
    },
  ],

  IndexError: [
    {
      pattern: /list assignment index out of range/,
      description: () => `リストの範囲外の場所に、代入か削除をしようとしました。`,
      hint: () => `要素を増やすときは append() を使ってください。`,
    },
    {
      pattern: /pop index out of range/,
      description: () => `pop() に、リストの範囲外の番号を指定しました。`,
      hint: () => `番号が 0 以上・リストの長さ未満であることを確認してください。`,
    },
    {
      pattern: /Cannot choose from an empty sequence/,
      description: () => `空のリストや文字列からは、random.choice() で選べません。`,
      hint: () => `選ぶ前に、要素が入っているか確認してください。`,
    },
    {
      pattern: /list index out of range/,
      description: () => `リストの範囲外にアクセスしようとしました。`,
      hint: () => `インデックスが 0 以上・リストの長さ未満であることを確認してください。`,
    },
    {
      pattern: /string index out of range/,
      description: () => `文字列の範囲外にアクセスしようとしました。`,
    },
    {
      pattern: /tuple index out of range/,
      description: () => `タプルの範囲外にアクセスしようとしました。`,
    },
    {
      pattern: /pop from empty list/,
      description: () => `空のリストから pop() しようとしました。`,
      hint: () => `pop() する前にリストの要素数を確認してください。`,
    },
  ],

  KeyError: [
    {
      pattern: /pop from an empty set/,
      description: () => `空の集合から pop() しようとしました。`,
      hint: () => `pop() する前に、要素が入っているか確認してください。`,
    },
    {
      pattern: /popitem\(\): dictionary is empty/,
      description: () => `空の辞書から popitem() しようとしました。`,
      hint: () => `popitem() する前に、要素が入っているか確認してください。`,
    },
    {
      pattern: /(.*)/,
      description: (key) => `辞書にキー ${key} が存在しません。`,
      hint: () => `in 演算子でキーの存在を確認してから取得してください。`,
    },
  ],

  AttributeError: [
    {
      pattern: /'(\w+)' object has no attribute '(\w+)'\. Did you mean: '(\w+)'\?/,
      description: (t, attr) => `${jpType(t)} には "${attr}" という属性・メソッドはありません。`,
      hint: (_t, _attr, suggestion) =>
        `もしかして "${suggestion}" の間違いではありませんか？\nスペルミスがないか確認してください。`,
    },
    {
      pattern: /'(\w+)' object has no attribute '(\w+)'/,
      description: (t, attr) => `${jpType(t)} には "${attr}" という属性・メソッドはありません。`,
      hint: () => `スペルミスがないか確認してください。`,
    },
    {
      pattern: /module '([\w.]+)' has no attribute '(\w+)'\. Did you mean: '(\w+)'\?/,
      description: (mod, attr) => `モジュール "${mod}" に "${attr}" はありません。`,
      hint: (_mod, _attr, suggestion) =>
        `もしかして "${suggestion}" の間違いではありませんか？\nスペルミスがないか確認してください。`,
    },
    {
      pattern: /module '([\w.]+)' has no attribute '(\w+)'/,
      description: (mod, attr) => `モジュール "${mod}" に "${attr}" はありません。`,
      hint: () => `関数名・属性名のスペルミスがないか確認してください。`,
    },
  ],

  ValueError: [
    {
      pattern: /(max|min)\(\) (?:iterable argument is empty|arg is an empty sequence)/,
      description: (func) => `空のリストなどには ${func}() が使えません。`,
      hint: (func) => `要素があるときだけ ${func}() を呼ぶようにしてください。`,
    },
    {
      pattern: /invalid literal for int\(\) with base \d+: '(.*)'/,
      description: (v) => `"${v}" は整数に変換できません。`,
      hint: () => `数字だけからなる文字列のみ int() で変換できます。`,
    },
    {
      pattern: /could not convert string to float: '(.*)'/,
      description: (v) => `"${v}" は小数に変換できません。`,
    },
    {
      pattern: /math domain error/,
      description: () => `定義できない数学的計算をしようとしました。`,
      hint: () => `負の数の平方根など、実数では計算できない式がないか確認してください。`,
    },
    {
      pattern: /not enough values to unpack \(expected (\d+), got (\d+)\)/,
      description: (expected, got) => `${expected} 個の変数に代入しようとしましたが、値は ${got} 個しかありません。`,
      hint: () => `左辺の変数の数と、右辺の要素の数を合わせてください。`,
    },
    {
      pattern: /too many values to unpack \(expected (\d+)\)/,
      description: (expected) => `代入先の変数は ${expected} 個ですが、値のほうが多すぎます。`,
      hint: () => `左辺の変数の数と、右辺の要素の数を合わせてください。`,
    },
    {
      pattern: /substring not found/,
      description: () => `指定した文字列が見つかりませんでした。`,
      hint: () => `見つからない場合に -1 を返す find() を使うか、in 演算子で存在を確認してから index() を使ってください。`,
    },
    {
      pattern: /list\.remove\(x\): x not in list/,
      description: () => `リストに存在しない要素を remove() しようとしました。`,
      hint: () => `remove() する前に in 演算子で要素の存在を確認してください。`,
    },
    {
      pattern: /(.+)/,
      description: (msg) => `値が不正です: ${msg}`,
      generic: true,
    },
  ],

  AssertionError: [
    {
      pattern: /^([\s\S]*)$/,
      description: (message) =>
        message ? `assert の条件が False でした: ${message}` : `assert の条件が False でした。`,
      hint: () => `assert の後ろの条件が成り立つように、値や処理を見直してください。`,
    },
  ],

  RecursionError: [
    {
      pattern: /maximum recursion depth exceeded/,
      description: () => `関数が無限に再帰呼び出しされて、限界を超えました。`,
      hint: () => `再帰を終了させる条件（ベースケース）が正しく設定されているか確認してください。`,
    },
  ],

  IndentationError: [
    {
      pattern: /expected an indented block after '(\w+)' statement on line (\d+)/,
      description: (kw, ln) => `${ln}行目の「${kw}」の中身がインデント（字下げ）されていません。`,
      hint: () => `if・for・while などのブロックの中身はスペース4つで字下げしてください。`,
    },
    {
      pattern: /expected an indented block after function definition on line (\d+)/,
      description: (ln) => `${ln}行目の関数定義の中身がインデント（字下げ）されていません。`,
      hint: () => `def の後のブロックはスペース4つで字下げしてください。`,
    },
    {
      pattern: /expected an indented block/,
      description: () => `インデント（字下げ）が必要です。`,
      hint: () => `if・for・while・def などのブロックの中身はスペース4つで字下げしてください。`,
    },
    {
      pattern: /unexpected indent/,
      description: () => `予期しないインデント（字下げ）があります。`,
      hint: () => `不要なスペースが先頭に入っていないか確認してください。`,
    },
    {
      pattern: /unindent does not match any outer indentation level/,
      description: () => `インデントの深さが揃っていません。`,
      hint: () => `同じブロック内ではインデント（スペースの数）を統一してください。`,
    },
  ],

  TabError: [
    {
      pattern: /inconsistent use of tabs and spaces in indentation/,
      description: () => `タブとスペースが混在しています。`,
      hint: () => `インデントはスペースかタブのどちらかに統一してください（このエディタではスペース4つを推奨）。`,
    },
  ],

  SyntaxError: [
    {
      pattern: /EOL while scanning string literal/,
      description: () => `文字列が閉じられていません。`,
      hint: () => `引用符（" または '）が対応しているか確認してください。`,
    },
    {
      pattern: /EOF while scanning triple-quoted string literal/,
      description: () => `三重引用符の文字列が閉じられていません。`,
    },
    {
      pattern: /unexpected EOF while parsing/,
      description: () => `コードが途中で終わっています。`,
      hint: () => `括弧やブロックが閉じられていないか確認してください。`,
    },
    {
      pattern: /expected ':'/,
      description: () => `コロン（:）が必要です。`,
      hint: () => `if・for・while・def などの行の最後にコロン（:）を付けてください。`,
    },
    {
      pattern: /'\(' was never closed/,
      description: () => `開き括弧 "(" が閉じられていません。`,
      hint: () => `対応する閉じ括弧 ")" を追加してください。`,
    },
    {
      pattern: /'\[' was never closed/,
      description: () => `開き括弧 "[" が閉じられていません。`,
      hint: () => `対応する閉じ括弧 "]" を追加してください。`,
    },
    {
      pattern: /'\{' was never closed/,
      description: () => `開き括弧 "{" が閉じられていません。`,
      hint: () => `対応する閉じ括弧 "}" を追加してください。`,
    },
    {
      pattern: /unmatched '\)'/,
      description: () => `対応する開き括弧のない ")" があります。`,
      hint: () => `括弧の数が合っているか確認してください。`,
    },
    {
      pattern: /unmatched '\]'/,
      description: () => `対応する開き括弧のない "]" があります。`,
    },
    {
      pattern: /unmatched '\}'/,
      description: () => `対応する開き括弧のない "}" があります。`,
    },
    {
      pattern: /unterminated triple-quoted string literal/,
      description: () => `三重引用符の文字列が閉じられていません。`,
    },
    {
      pattern: /unterminated string literal/,
      description: () => `文字列が閉じられていません。`,
      hint: () => `引用符（" または '）が対応しているか確認してください。`,
    },
    {
      pattern: /invalid character '(.+)' \(U\+[0-9A-Fa-f]+\)/,
      description: (ch) => `全角文字 "${ch}" が使われています。`,
      hint: () => `記号や区切り文字は半角で入力してください。全角のカンマ「，」や丸括弧「（）」に注意してください。`,
    },
    {
      pattern: /invalid non-printable character U\+3000/,
      description: () => `全角スペースが紛れ込んでいます。`,
      hint: () => `インデントや区切りには半角スペースを使ってください。`,
    },
    {
      pattern: /cannot assign to (True|False|None) here\. Maybe you meant '=='/,
      description: (kw) => `${kw} に代入しようとしています。比較のつもりで「=」を使っている可能性があります。`,
      hint: (kw) => `値が等しいかを調べるときは「==」を使います。例: if x == ${kw}:`,
    },
    {
      pattern: /cannot assign to (True|False|None)/,
      description: (kw) => `${kw} は予約語（特別な値）なので、変数名として使ったり代入したりできません。`,
      hint: () => `別の名前に変えてください。例: flag や is_ok`,
    },
    {
      pattern: /'(True|False|None)' is an illegal expression for augmented assignment/,
      description: (kw) => `${kw} は予約語（特別な値）なので、「+=」などで変更できません。`,
      hint: () => `True / False / None は変数名に使えません。別の名前に変えてください。`,
    },
    {
      pattern: /cannot use assignment expressions with (True|False|None)/,
      description: (kw) => `${kw} は予約語（特別な値）なので、「:=」で代入できません。`,
      hint: () => `別の名前に変えてください。`,
    },
    {
      pattern: /cannot delete (True|False|None)/,
      description: (kw) => `${kw} は予約語（特別な値）なので、del で削除できません。`,
    },
    {
      // 属性や添字への代入そのものは正しいので、条件の中の「=」が原因
      pattern: /cannot assign to (?:attribute|subscript) here\./,
      description: () => `ここでは「=」で代入できません。比べるなら「==」を使います。`,
      hint: () => `値が等しいかを調べるときは「==」を使います。例: if a[0] == 1:`,
    },
    {
      pattern: /cannot assign to __debug__/,
      description: () => `__debug__ は Python が使う名前なので、代入できません。`,
      hint: () => `別の名前に変えてください。`,
    },
    {
      pattern: /cannot assign to ([a-z][a-z -]*?)(?: here\.|$)/,
      description: (target) => `${jpTarget(target)} には代入できません。`,
      hint: () => `「=」の左には変数名などを書きます。\n値が等しいかを調べるときは「==」を使います。`,
    },
    {
      pattern: /'([a-z][a-z -]*)' is an illegal expression for augmented assignment/,
      description: (target) => `${jpTarget(target)} は「+=」などで変更できません。`,
      hint: () => `「+=」の左には変数名などを書きます。`,
    },
    {
      pattern: /cannot delete ([a-z][a-z -]*[a-z])/,
      description: (target) => `${jpTarget(target)} は del で削除できません。`,
      hint: () => `del の後ろには変数名などを書きます。`,
    },
    {
      pattern: /invalid (?:decimal|hexadecimal|octal|binary) literal/,
      description: () => `数字の書き方が正しくありません。数字のすぐ後ろに文字は書けません。`,
      hint: () => `名前は数字で始められません。例: 2x → x2\n掛け算は「2 * x」と書きます。`,
    },
    {
      pattern: /invalid digit '(.)' in (?:octal|binary) literal/,
      description: (digit) => `この書き方の数には、'${digit}' は使えません。`,
      hint: () => `0b で始まる数は 0 と 1、0o で始まる数は 0〜7 だけで書きます。`,
    },
    {
      pattern: /leading zeros in decimal integer literals are not permitted/,
      description: () => `整数は、0 で始まる書き方ができません。`,
      hint: () => `先頭の 0 を消してください。例: 09 → 9`,
    },
    {
      pattern: /closing parenthesis '(.)' does not match opening parenthesis '(.)'(?: on line (\d+))?/,
      description: (close, open, line) =>
        `括弧の種類が合っていません。${line ? `${line}行目の` : ''}"${open}" を "${close}" で閉じようとしています。`,
      hint: () => `( ) [ ] { } は、同じ種類どうしで組にしてください。`,
    },
    {
      pattern: /Missing parentheses in call to 'print'/,
      description: () => `print は関数なので、括弧 () を付けて呼び出す必要があります。`,
      hint: () => `例: print("こんにちは")`,
    },
    {
      pattern: /invalid syntax\. Perhaps you forgot a comma\?/,
      description: () => `文法エラーがあります。カンマ（,）が足りない可能性があります。`,
      hint: () => `リストや関数の引数の区切りにカンマがあるか確認してください。`,
    },
    {
      pattern: /invalid syntax\. Maybe you meant '==' or ':=' instead of '='\?/,
      description: () => `比較のつもりで代入の「=」を使っている可能性があります。`,
      hint: () => `値が等しいかを調べるときは「==」を使います。例: if x == 3:`,
    },
    {
      pattern: /'return' outside function/,
      description: () => `return を関数の外で使っています。`,
      hint: () => `return は def で定義した関数の中でのみ使えます。`,
    },
    {
      pattern: /'break' outside loop/,
      description: () => `break をループの外で使っています。`,
    },
    {
      pattern: /'continue' (?:outside|not properly in) loop/,
      description: () => `continue をループの外で使っています。`,
    },
    {
      pattern: /invalid syntax/,
      description: () => `文法エラーがあります。`,
      hint: () => `コロン（:）の付け忘れ、括弧の対応ミス、予約語（if・for・class など）を名前に使っていないかなどを確認してください。`,
    },
  ],

  FileNotFoundError: [
    {
      pattern: /\[Errno 2\] No such file or directory: '(.*)'/,
      description: (path) => `ファイルまたはディレクトリ "${path}" が存在しません。`,
      hint: (path) => {
        if (path.includes('mnt') || path.includes('outputs') || path.includes('Downloads') || path.includes('Desktop')) {
          return `plt.savefig() でローカルパスへの保存はブラウザ上では動作しません。\nグラフはコード実行後に自動的にモーダルで表示されます。savefig() の行を削除してください。`
        }
        return `パスが正しいか確認してください。ブラウザ上ではローカルファイルシステムにアクセスできません。`
      },
    },
    {
      pattern: /\[Errno 44\] No such file or directory: '(.*)'/,
      description: (path) => `ファイルまたはディレクトリ "${path}" が存在しません。`,
      hint: () => `plt.savefig() でローカルパスへの保存はブラウザ上では動作しません。\nグラフはコード実行後に自動的にモーダルで表示されます。savefig() の行を削除してください。`,
    },
  ],

  ModuleNotFoundError: [
    {
      pattern: /No module named '(\w+)'/,
      description: (name) => `モジュール "${name}" が見つかりません。`,
      hint: () => `このブラウザ環境では使えないライブラリの可能性があります。`,
    },
  ],

  ImportError: [
    {
      pattern: /cannot import name '(\w+)' from '(\w+)'/,
      description: (name, mod) => `モジュール "${mod}" から "${name}" をインポートできません。`,
      hint: () => `名前のスペルミスや、そのモジュールに実際に存在するかを確認してください。`,
    },
  ],

  UnboundLocalError: [
    {
      pattern: /cannot access local variable '(\w+)' where it is not associated with a value/,
      description: (name) => `ローカル変数 "${name}" が代入前に使われています。`,
      hint: () =>
        `関数内でその変数に値を代入する行より前に使っていないか確認してください。同名のグローバル変数がある場合は global 宣言が必要です。`,
    },
    {
      pattern: /local variable '(\w+)' referenced before assignment/,
      description: (name) => `ローカル変数 "${name}" が代入前に使われています。`,
      hint: () =>
        `関数内でその変数に値を代入する行より前に使っていないか確認してください。同名のグローバル変数がある場合は global 宣言が必要です。`,
    },
  ],

  StopIteration: [
    {
      pattern: /(.*)/,
      description: () => `イテレータの要素がなくなりました。`,
    },
  ],
}
