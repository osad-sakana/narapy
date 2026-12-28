import type { SourceFile } from '../lib/projectFiles'

// 「import *」。かっこや行の継続（\）をはさんでもよい
const IMPORT_STAR = /\bimport[\s\\(]*\*/

// 読み込み先が定数だけかを調べるのは Narapy 規則なので、必要なときだけファイルを渡す
// ほかのファイルからの使われ方を見る規則（global・return・使わない import）
const NEEDS_OTHER_FILES = /\b(?:import|global|def)\b/

export function filesForDiagnose(
  code: string,
  rulesOn: boolean,
  getSourceFiles: (() => readonly SourceFile[]) | undefined,
): readonly SourceFile[] | undefined {
  return rulesOn && (IMPORT_STAR.test(code) || NEEDS_OTHER_FILES.test(code)) ? getSourceFiles?.() : undefined
}
