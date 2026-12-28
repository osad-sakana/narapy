import type { FileEntry } from '../explorer/types'

// 推論（補完・ホバー・型名）の Worker に渡す、エクスプローラー上の .py
export interface SourceFile {
  readonly kind: 'text'
  readonly path: string
  readonly data: string
}

// 大きなプロジェクトで Worker への受け渡しが重くならないようにする
const MAX_TOTAL_CHARS = 500_000

// 作業ディレクトリの外へ書かないよう、相対パスで `.` `..` や空の区切りを含まないものだけ
export function isSafeSourcePath(path: string): boolean {
  return path.endsWith('.py') && !path.includes('\\') && !path.includes('\0')
    && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

export function selectSourceFiles(files: readonly FileEntry[]): SourceFile[] {
  let total = 0
  return files.flatMap(({ path, content }) => {
    if (content.kind !== 'text' || !isSafeSourcePath(path)) return []
    total += content.data.length
    return total > MAX_TOTAL_CHARS ? [] : [{ kind: 'text', path, data: content.data }]
  })
}
