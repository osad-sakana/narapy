// 共有リンクのフラグメント(# の後ろ)を作る。名前は任意で、空なら従来と同じ形にする。
export function buildShareHash(kind: 'code' | 'project', encoded: string, name: string): string {
  const base = `${kind}=${encoded}`
  const trimmed = name.trim()
  return trimmed === '' ? base : `${base}&name=${encodeURIComponent(trimmed)}`
}
