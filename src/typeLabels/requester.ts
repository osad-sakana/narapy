import { createLatestRequester, type LatestRequester, type LatestRequesterDeps } from '../lib/latestRequester'
import { parseTypeLabelsResult, type TypeLabelsResult } from './result'

export function createTypeLabelsRequester(deps: LatestRequesterDeps<'types'>): LatestRequester<TypeLabelsResult> {
  return createLatestRequester(deps, {
    requestType: 'types',
    doneType: 'types_done',
    errorType: 'types_error',
    parse: parseTypeLabelsResult,
  })
}
