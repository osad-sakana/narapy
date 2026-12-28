import type { Diagnostic } from '../lint/diagnoseResult'

export interface Described {
  readonly description: string
  readonly reason?: string
  readonly hint?: string
}

type Params = Readonly<Record<string, string>>

// 変数名か a.b の形
const PLAIN_NAME = /^[\p{L}\p{N}_]+(\.[\p{L}\p{N}_]+)*$/u

// 違反の description は「〜するべきです。」、提案は「〜したほうがいいです。」で終える（issue #127）
const RULES: Record<string, (p: Params) => Described> = {
  const_reassign: p => ({
    description: `定数「${p.name}」は、代入し直さないようにするべきです。`,
    reason: '大文字の名前は「最初に決めたら変えない値」という約束です。',
    hint: '値を変えたいときは、小文字の名前の別の変数を使ってください。',
  }),
  const_mutate: p => ({
    description: `定数「${p.name}」の中身は、変えないようにするべきです。`,
    reason: '大文字の名前は「最初に決めたら変えない値」という約束です。',
    hint: `中身を変えるなら「${p.name.toLowerCase()}」のような小文字の名前にするか、コピーしてから変えてください。`,
  }),
  private_access: p => ({
    description: `「_」で始まる「${p.name}」は、外から使わないようにするべきです。`,
    reason: '「_」で始まる名前は「クラスの中だけで使う」という約束です。',
    hint: 'そのクラスに用意されたメソッドを使うか、必要ならクラスにメソッドを足してください。外から使う値なら、名前の「_」を外してください。',
  }),
  private_import: p => ({
    description: `「${p.module}」の「${p.name}」は、import しないようにするべきです。`,
    reason: '「_」で始まる名前は「そのファイルの中だけで使う」という約束です。',
    hint: '「_」の付いていない関数や値を使ってください。',
  }),
  dunder: p => ({
    description: `「${p.name}」のような「__」で囲んだ名前は、自分で作らないようにするべきです。`,
    reason: '「__名前__」は、Python が特別な意味で使うために取ってある名前です。',
    hint: p.suggestion
      ? `「${p.suggestion}」のように、前後の「__」を外してください。`
      : '前後の「__」を外した、別の名前に変えてください。',
  }),
  type_hint: p => ({
    description: typeHintDescription(p),
    reason: `ここは ${p.actual} の値です。型ヒントは、読む人との約束です。`,
    hint: '値を型ヒントに合わせるか、型ヒントの方を直してください。',
  }),
  mutable_default: p => ({
    description: `引数「${p.name}」の初期値は、None にするべきです。`,
    reason: '初期値の list や dict は 1 つだけ作られ、呼び出しのたびに使い回されます。',
    hint: `「${p.name}=None」にして、関数の中で「if ${p.name} is None:」のときに作ってください。`,
  }),
  assign_none: p => ({
    description: `「${p.method}()」の結果は、代入しないようにするべきです。`,
    reason: `「${p.method}()」は「${p.name}」そのものを書き換えて、None を返します。`,
    // name が式のときは、先に変数へ入れないと書き換えた結果が残らない
    hint: !PLAIN_NAME.test(p.name)
      ? `先に「${p.name}」を変数に入れて、次の行で「変数.${p.method}(...)」と書いてください。`
      : `「${p.name}.${p.method}(...)」とだけ書いてください。`,
  }),
  stdlib_filename: p => ({
    description: `ファイル名「${p.name}.py」は、変えるべきです。`,
    reason: `Python に「${p.name}」という標準モジュールがあり、import したときに取り違えます。`,
    hint: `「my_${p.name}.py」のような名前に変えてください。`,
  }),
  snake_case: p => ({
    description: `変数や関数の名前「${p.name}」は、snake_case にするべきです。`,
    reason: 'Python では、小文字の単語を「_」でつなぐのが約束です。',
    hint: renameHint(p.name, p.suggestion),
  }),
  pascal_case: p => ({
    description: `クラスの名前「${p.name}」は、PascalCase にするべきです。`,
    reason: 'Python では、クラス名の単語の頭を大文字にするのが約束です。',
    hint: renameHint(p.name, p.suggestion),
  }),
  shadow_builtin: p => ({
    description: `組み込みの名前「${p.name}」は、上書きしないようにするべきです。`,
    reason: `上書きすると、Python がもともと持っている「${p.name}」が使えなくなります。`,
    hint: renameHint(p.name, p.suggestion),
  }),
  compare_literal: p => ({
    description: `「${p.op} ${p.value}」は、書かないようにするべきです。`,
    reason: p.value === 'None' ? 'None かどうかは「is」で調べるのが約束です。' : 'True / False は、そのまま条件にできます。',
    hint: p.suggestion ? `「${p.suggestion}」と書いてください。` : '比較をやめて、値をそのまま条件にするか「is」を使ってください。',
  }),
  bare_except: () => ({
    description: '「except:」には、エラーの種類を書くべきです。',
    reason: '種類を書かないと、書き間違いのエラーや停止の操作まで受け止めてしまいます。',
    hint: '「except ValueError:」のように書いてください。',
  }),
  star_import: p => ({
    description: '「import *」は、使わないようにするべきです。',
    reason: 'どの名前がどこから来たのか分からなくなり、知らないうちに上書きされます。',
    hint: starImportHint(p),
  }),
  bool_name: p => ({
    description: p.target === 'function'
      ? `True / False を返す関数「${p.name}」の名前は、is_ / has_ / can_ / should_ で始めるべきです。`
      : `True / False を入れる「${p.name}」の名前は、is_ / has_ / can_ / should_ で始めるべきです。`,
    reason: '名前を読むだけで「はい・いいえ」の値だと分かります。',
    hint: boolNameHint(p),
  }),
  confusing_name: p => ({
    description: `「${p.name}」という 1 文字の名前は、使わないようにするべきです。`,
    reason: '小文字の「l」は、数字の「1」と見間違えます。',
    hint: '「length」や「line」のように、意味の分かる名前にしてください。',
  }),
  global_statement: p => ({
    description: `関数の中で「global ${p.name}」は、使わないようにするべきです。`,
    reason: 'どこで値が変わるのかが追いにくくなります。',
    hint: '値は引数で受け取り、変えた値は return で返してください。',
  }),
  deep_nesting: p => ({
    description: 'if や for の入れ子は、3 段までにするべきです。',
    reason: `ここは ${p.depth} 段目です。深くなるほど、どの条件の中なのか分からなくなります。`,
    hint: '中の処理を関数に分けるか、先に continue や return で抜けてください。',
  }),
  loop_mutation: p => ({
    description: `for で回している「${p.name}」は、中で要素を足したり消したりしないようにするべきです。`,
    reason: '要素の位置がずれて、飛ばされたり、ループが終わらなくなったりします。',
    hint: loopMutationHint(p),
  }),
  missing_return: p => ({
    description: `関数「${p.name}」は、どの場合も return で値を返すようにするべきです。`,
    reason: 'return しない場合があると、そのときは None が返ります。',
    hint: '条件に当てはまらないときの return を、最後に書いてください。',
  }),
  duplicate_function: p => ({
    description: `「${p.name}」という名前の関数は、2 回定義しないようにするべきです。`,
    reason: `${p.line} 行目の「${p.name}」が、後のもので上書きされて使えなくなります。`,
    hint: 'どちらかを消すか、別の名前に変えてください。',
  }),
  range_len: p => ({
    description: `添字を取り出すためだけの「range(len(${p.name}))」は、使わないようにするべきです。`,
    reason: 'list や文字列は、for で要素をそのまま取り出せます。',
    hint: `「for item in ${p.name}:」と書いて、「${p.name}[${p.index}]」の代わりに「item」を使ってください。`,
  }),
  return_bool: p => ({
    description: 'True / False を返すだけの「if」は、書かないようにするべきです。',
    reason: '条件の式は、それ自体が True か False になります。',
    hint: returnBoolHint(p),
  }),
  attribute_outside_init: p => ({
    description: `属性「${p.name}」は、「__init__」で作るべきです。`,
    reason: `「${p.method}()」を呼ぶ前に使うと、属性が無くてエラーになります。`,
    hint: `「__init__」の中で、「self.${p.name} = 最初の値」と書いてください。`,
  }),
  unused_import: p => ({
    description: `使っていない「${p.name}」は、import しないほうがいいです。`,
    reason: '使わない import があると、何に必要なのか読む人が迷います。',
    hint: 'この import を消してください。',
  }),
  unused_variable: p => ({
    description: `使っていない変数「${p.name}」は、消したほうがいいです。`,
    reason: '入れた値をどこでも使っていません。名前の書き間違いかもしれません。',
    hint: unusedVariableHint(p),
  }),
  string_concat: () => ({
    description: '文字列に値を入れるときは、f-string を使ったほうがいいです。',
    reason: '「+」と「str()」をつなぐより、できあがる文が読み取りやすくなります。',
    hint: '「f"点数は{score}点"」のように書いてください。',
  }),
  isinstance_check: p => ({
    description: '型を調べるときは、「isinstance()」を使ったほうがいいです。',
    reason: '「isinstance()」は、その型を受け継いだ型の値も同じ仲間として扱います。',
    hint: p.suggestion ? `「${p.suggestion}」と書いてください。` : '「isinstance(値, 型)」と書いてください。',
  }),
  too_many_arguments: p => ({
    description: `関数「${p.name}」の引数は、4 個までにしたほうがいいです。`,
    reason: `今は ${p.count} 個あります。多いと、呼ぶときに順番を間違えます。`,
    hint: '関係のある値を list やクラスにまとめるか、関数を分けてください。',
  }),
  repeated_code: p => ({
    description: '同じ処理の繰り返しは、「for」を使ったほうがいいです。',
    reason: `同じ書き方が ${p.count} 回続いています。直すときに、全部を直すことになります。`,
    hint: `「for _ in range(${p.count}):」の中に、1 回分だけ書いてください。`,
  }),
  vague_name: p => ({
    description: `「${p.name}」は、中身が分かる名前にしたほうがいいです。`,
    reason: `「${p.name}」では、何が入っているのか読み取れません。`,
    hint: '「total」や「scores」のように、入れる値を表す名前にしてください。',
  }),
  negative_bool: p => ({
    description: `「${p.name}」は、否定の形でない名前にしたほうがいいです。`,
    reason: '「not」を付けて使うと二重の否定になり、読み違えます。',
    hint: p.suggestion ? `「${p.suggestion}」のように、肯定の形にしてください。` : '肯定の形の、別の名前に変えてください。',
  }),
  multi_statement: () => ({
    description: '1 行には、文を 1 つだけ書いたほうがいいです。',
    reason: '1 行に詰め込むと、どこで何をしているか読み取りにくくなります。',
    hint: '改行して、次の行に書いてください。',
  }),
}

function typeHintDescription(p: Params): string {
  if (p.where === 'return') return `「${p.name}」は、型ヒントのとおり ${p.expected} を返すようにするべきです。`
  if (p.where === 'element') return `「${p.name}」の要素には、型ヒントのとおり ${p.expected} の値を入れるようにするべきです。`
  return `「${p.name}」には、型ヒントのとおり ${p.expected} の値を入れるようにするべきです。`
}

function unusedVariableHint(p: Params): string {
  if (!p.call) return 'いらなければ、この代入を消してください。'
  // 型ヒントは一緒に消し、a = b = f() は使っていない名前の分だけを消す
  const target = p.annotated ? '「=」とその左側' : `「${p.name} =」`
  return `右側の処理が必要なら、${target}だけを消してください。`
}

function loopMutationHint(p: Params): string {
  // 足した要素も回したいとき（探索など）は、コピーを回すと途中で終わる
  if (['append', 'extend', 'insert', '+='].includes(p.method)) {
    return `足した要素も処理するなら「while index < len(${p.name}):」で「${p.name}[index]」を順に取り出し（index は 0 から 1 ずつ増やす）、そうでなければ新しい list に足してください。`
  }
  return `コピーの「${p.name}[:]」を回すか、残す要素を新しい list に入れてください。`
}

function returnBoolHint(p: Params): string {
  if (p.suggestion) return `「return ${p.suggestion}」と書いてください。`
  return p.negated ? '条件の式の全体を ( ) で囲み、前に not を付けて return してください。' : '条件の式を、そのまま return してください。'
}

function starImportHint(p: Params): string {
  const fix = p.module.startsWith('.')
    ? `「from ${p.module} import 名前」と書いてください。`
    : `「import ${p.module}」か「from ${p.module} import 名前」と書いてください。`
  if (!p.file) return fix
  return `定数（大文字の名前）だけのファイルなら「import *」で読めます。「${p.file}」の ${p.line} 行目を直すか、${fix}`
}

// 名前だけでは状態か指示か分からないので、意味を添えて 2 つの案を出す
function boolNameHint(p: Params): string {
  // 関数の案は is_ だけ
  if (p.target === 'function') return renameHint(p.name, p.suggestion)
  const state = p.suggestion ? `状態を表すなら「${p.suggestion}」` : ''
  const order = p.should ? `する・しないを指示するなら「${p.should}」` : ''
  // 引数は指示のことが多い。片方がぶつかって残り 1 つでも、どの意味の案かを伝える
  const choices = (p.target === 'argument' ? [order, state] : [state, order]).filter(Boolean)
  return choices.length ? `${choices.join('、')}に変えてください。` : renameHint(p.name, '')
}

function renameHint(name: string, suggestion: string): string {
  return suggestion ? `「${name}」→「${suggestion}」に変えてください。` : '別の名前に変えてください。'
}

export function describeRule(d: Diagnostic): Described {
  const build = RULES[d.code ?? '']
  if (!build) return { description: 'Narapy 規則に合わない書き方があります。' }
  return build(d.params ?? {})
}
