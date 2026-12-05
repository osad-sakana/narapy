/**
 * Python の予約語（`keyword.kwlist` / `keyword.softkwlist`、Python 3.12）が、チップの対象か対象外かの一覧。
 * coverage.test.ts が、3.12 の語がすべてここに載っていることと、対象の語がサンプルでチップになることを確かめる。
 * Python を更新して語が増えたら、テストの一覧（PY312_KEYWORDS）を更新し、ここに足す。
 */
export type Coverage =
  | { readonly mode: 'chip'; readonly sample: string }
  | { readonly mode: 'excluded'; readonly reason: string }

const chip = (sample: string): Coverage => ({ mode: 'chip', sample })
const excluded = (reason: string): Coverage => ({ mode: 'excluded', reason })

const VALUE = '値と同じ扱い（Monaco の keyword の色が付く。Kururi の true / false / null と同じ）'

export const KEYWORD_COVERAGE: Readonly<Record<string, Coverage>> = {
  False: excluded(VALUE),
  None: excluded(VALUE),
  True: excluded(VALUE),
  and: chip('a and b'),
  as: chip('import a as b'),
  assert: chip('assert x'),
  async: chip('async def f(): pass'),
  await: chip('await f()'),
  break: chip('while a:\n    break'),
  class: chip('class A: pass'),
  continue: chip('while a:\n    continue'),
  def: chip('def f(): pass'),
  del: chip('del x'),
  elif: chip('if a:\n    pass\nelif b:\n    pass'),
  else: chip('if a:\n    pass\nelse:\n    pass'),
  except: chip('try:\n    pass\nexcept E:\n    pass'),
  finally: chip('try:\n    pass\nfinally:\n    pass'),
  for: chip('for x in xs:\n    pass'),
  from: chip('from a import b'),
  global: chip('global x'),
  if: chip('if a:\n    pass'),
  import: chip('import a'),
  in: chip('a in b'),
  is: chip('a is b'),
  lambda: chip('f = lambda: 0'),
  nonlocal: chip('nonlocal x'),
  not: chip('not a'),
  or: chip('a or b'),
  pass: chip('pass'),
  raise: chip('raise E'),
  return: chip('return 1'),
  try: chip('try:\n    pass\nexcept E:\n    pass'),
  while: chip('while a:\n    pass'),
  with: chip('with a as b:\n    pass'),
  yield: chip('yield 1'),
  // soft keyword
  _: excluded('名前として使われることが大半で、case の _ だけを文脈で拾うほどの価値がない'),
  case: chip('match x:\n    case 1:\n        pass'),
  match: chip('match x:\n    case 1:\n        pass'),
  type: excluded('3.12 の型エイリアス文は学習の初期に出ない。組み込み関数 type() と見分けるために文脈の判定が要る'),
}

/** 語ではない記号のうち、チップを付けないもの（理由つき） */
export const EXCLUDED_SYMBOLS: Readonly<Record<string, string>> = {
  '+ - * /': '二項の算術。意味が自明で、*args・単項の - と区別が要るため',
  ': （見出しの行末・注釈・辞書・lambda）': '多すぎてラベルが騒がしくなる。スライスの : だけ灰色にする',
  ', . ; ...': '区切り・属性。ラベルにする意味の訳が無い',
  '単独の * と /': '仮引数のキーワード専用・位置専用の印。学習の初期に出ない',
}
