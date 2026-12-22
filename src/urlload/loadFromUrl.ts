import type { NarapyProject } from '../fileio/index'
import { decodeCodeParam, decodeProjectParam } from './decode'
import { fetchNarapyFromUrl } from './fetchProject'
import { parseUrlLoadParams } from './params'
import { sanitizeSharedName } from './sharedName'

export interface UrlLoadResult {
  project: NarapyProject
  source: 'project' | 'code' | 'projectUrl'
  // URL の name= を整えたもの。無ければ付かない(呼び出し側が既定名にする)
  name?: string
}

// 優先順位: #project= > #code= > ?project=<URL> (issue #32)
export async function resolveProjectFromUrl(
  hash: string = window.location.hash,
  search: string = window.location.search,
): Promise<UrlLoadResult | null> {
  const params = parseUrlLoadParams(hash, search)
  const name = sanitizeSharedName(params.name)
  const withName = (result: UrlLoadResult): UrlLoadResult => (name ? { ...result, name } : result)

  if (params.project) {
    return withName({ project: decodeProjectParam(params.project), source: 'project' })
  }
  if (params.code) {
    return withName({ project: decodeCodeParam(params.code), source: 'code' })
  }
  if (params.projectUrl) {
    return withName({ project: await fetchNarapyFromUrl(params.projectUrl), source: 'projectUrl' })
  }
  return null
}
