import type { SourceFile } from '../lib/projectFiles'

// 「import *」。かっこや行の継続（\）をはさんでもよい
const IMPORT_STAR = /\bimport[\s\\(]*\*/

// 読み込み先が定数だけかを調べるのは Narapy 規則なので、必要なときだけファイルを渡す
export function filesForDiagnose(
  code: string,
  rulesOn: boolean,
  getSourceFiles: (() => readonly SourceFile[]) | undefined,
): readonly SourceFile[] | undefined {
  return rulesOn && IMPORT_STAR.test(code) ? getSourceFiles?.() : undefined
}
