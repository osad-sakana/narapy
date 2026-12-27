const JA_TYPE_NAMES = new Map([
  ['int', '整数'],
  ['float', '小数'],
  ['str', '文字列'],
  ['list', 'リスト'],
  ['tuple', 'タプル'],
  // ループ変数の役割（typeLabels.py が型の代わりに返す）
  ['narapy_loop_count', 'ループ回数'],
  ['narapy_iterator', 'イテレータ'],
])

const translate = (type: string): string => JA_TYPE_NAMES.get(type) ?? type

/** 表示する型名。よく使う型は日本語にし、ほかはそのまま出す。`tuple(int,str)` は中身も訳す */
export function typeName(type: string): string {
  const [head, items] = type.replace(/\)$/, '').split('(')
  return items === undefined ? translate(head) : `${translate(head)}(${items.split(',').map(translate).join(', ')})`
}
