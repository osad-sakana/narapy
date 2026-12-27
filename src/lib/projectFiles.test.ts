import { describe, expect, it } from 'vitest'
import { isSafeSourcePath, selectSourceFiles } from './projectFiles'

const text = (path: string, data = '') => ({ path, content: { kind: 'text' as const, data } })

describe('selectSourceFiles', () => {
  it('テキストの .py だけを渡す', () => {
    const files = [text('a.py', 'x = 1'), text('pkg/b.py'), text('memo.txt'),
      { path: 'c.py', content: { kind: 'binary' as const, data: new Uint8Array(), mime: '' } }]
    expect(selectSourceFiles(files).map((f) => f.path)).toEqual(['a.py', 'pkg/b.py'])
  })
  it('外へ出るパスは渡さない', () => {
    expect(['../a.py', '/a.py', 'a/./b.py', 'a//b.py', 'a\\b.py'].filter(isSafeSourcePath)).toEqual([])
  })
  it('合計が大きすぎる分は渡さない', () => {
    expect(selectSourceFiles([text('a.py', 'x'.repeat(500_001))])).toEqual([])
  })
})
