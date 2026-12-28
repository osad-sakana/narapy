import { createLatestRequester, type LatestRequester, type LatestRequesterDeps } from '../lib/latestRequester'
import { parseNameMarksResult, type NameMarksResult } from './result'

export type NameMarksRequesterDeps = LatestRequesterDeps<'names'>
export type NameMarksRequester = LatestRequester<NameMarksResult>

export function createNameMarksRequester(deps: NameMarksRequesterDeps): NameMarksRequester {
  return createLatestRequester(deps, {
    requestType: 'names',
    doneType: 'names_done',
    errorType: 'names_error',
    parse: parseNameMarksResult,
  })
}
