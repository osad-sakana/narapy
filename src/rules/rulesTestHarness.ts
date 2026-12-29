import { readFileSync } from 'node:fs'
import { expect } from 'vitest'
import { loadPyodide, type PyodideInterface } from 'pyodide'

// 本番の補完 Worker と同じ順で、同じグローバルへ読み込む
const PYTHON_SOURCES = [
  '../lint/missingCall.py', '../names/nameMarks.py', '../lint/misplacedDef.py', '../lint/diagnose.py',
  './infer.py', './certain.py', './naming.py', './constants.py', './hints.py', './structure.py', './suggest.py',
  './rules.py',
]

export interface Diag {
  kind: string
  severity: string
  line: number
  code?: string
  errorType?: string
  params?: Record<string, string>
}

export async function loadRulesPython(): Promise<PyodideInterface> {
  const py = await loadPyodide()
  for (const path of PYTHON_SOURCES) py.runPython(readFileSync(new URL(path, import.meta.url), 'utf-8'))
  return py
}

export function checkSource(
  py: PyodideInterface, source: string, rulesOn = true, path = 'main.py', files: Record<string, string> = {},
): Diag[] {
  const fn = py.globals.get('_narapy_check_source')
  try {
    const result = JSON.parse(fn(source, rulesOn, path, JSON.stringify(files)) as string) as { status: string; diagnostics: Diag[]; failed?: string[] }
    expect(result.status).toBe('ok')
    expect(result.failed ?? []).toEqual([])
    return result.diagnostics
  } finally {
    fn.destroy()
  }
}
