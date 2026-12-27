const JA_TYPE_NAMES = new Map([
  ['int', '整数'],
  ['float', '小数'],
  ['str', '文字列'],
  ['list', 'リスト'],
  ['tuple', 'タプル'],
])

/** 表示する型名。よく使う型は日本語にし、ほかはそのまま出す */
export function typeName(type: string): string {
  return JA_TYPE_NAMES.get(type) ?? type
}
