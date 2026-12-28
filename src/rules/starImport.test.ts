// import * は、定数だけを書いた自分のファイルなら使ってよい
import { beforeAll, describe, expect, it } from 'vitest'
import type { PyodideInterface } from 'pyodide'
import { checkSource, loadRulesPython, type Diag } from './rulesTestHarness'
import { describeRule } from './describeRule'
import type { Diagnostic } from '../lint/diagnoseResult'

let py: PyodideInterface

beforeAll(async () => {
  py = await loadRulesPython()
}, 60_000)

const star = (source: string, files: Record<string, string>, path = 'main.py'): Diag | undefined =>
  checkSource(py, source, true, path, files).find(d => d.code === 'star_import')

const CONSTANTS = '"""設定"""\nimport pygame\nfrom math import pi\n# 画面\nWIDTH = 800\nW = 1\nH, FPS_MAX = 2, 60\nTITLE: str = "a"\n_SECRET = 1\nRED = pygame.Color(255, 0, 0)\n__all__ = ["WIDTH"]\n'

describe('定数だけのファイル', () => {
  it('残りをまとめて受ける定数も許可する', () => {
    expect(star('from settings import *', { 'settings.py': 'A_B, *REST = 1, 2, 3' })).toBeUndefined()
  })

  it.each([
    ['from settings import *', 'main.py', 'settings.py'],
    ['from my_values import *', 'main.py', 'my_values.py'],
    ['from game.values import *', 'main.py', 'game/values.py'],
    ['from .values import *', 'game/main.py', 'game/values.py'],
    ['from ..values import *', 'game/sub/main.py', 'game/values.py'],
    ['from values import *', 'main.py', 'values/__init__.py'],
  ])('%s は許可する', (source, path, file) => {
    expect(star(source, { [file]: CONSTANTS }, path)).toBeUndefined()
  })

  it.each([
    ['小文字の変数', 'speed = 5'],
    ['関数', 'def f():\n    pass'],
    ['クラス', 'class A:\n    pass'],
    ['if', 'if True:\n    MAX = 1'],
    ['呼び出し', 'print("a")'],
    ['足し込み', 'MAX = 1\nMAX += 1'],
    ['属性への代入', 'import os\nos.X = 1'],
    ['別の import *', 'from other import *'],
  ])('%s があれば違反にして、行を伝える', (_label, extra) => {
    const found = star('from settings import *', { 'settings.py': `A_B = 1\n${extra}` })
    expect(found?.params?.file).toBe('settings.py')
    expect(Number(found?.params?.line)).toBeGreaterThan(1)
  })

  it.each([
    ['ファイルが無い', 'from settings import *', {}],
    ['ライブラリ', 'from pygame.locals import *', {}],
    ['標準モジュール', 'from math import *', { 'math.py': 'A_B = 1' }],
    ['文法エラーのファイル', 'from settings import *', { 'settings.py': 'A_B = ' }],
    ['上の階層が無い相対 import', 'from .values import *', { 'values.py': 'A_B = 1' }],
    ['パッケージが優先される', 'from values import *', { 'values.py': 'A_B = 1', 'values/__init__.py': 'a = 1' }],
  ])('%s は違反', (_label, source, files) => {
    expect(star(source, files)).toBeDefined()
  })

  it('直し方は、定数以外がある行を示す', () => {
    const d = { kind: 'rule', code: 'star_import', params: { module: 'settings', file: 'settings.py', line: '3' } }
    const hint = describeRule(d as unknown as Diagnostic).hint
    expect(hint).toContain('settings.py')
    expect(hint).toContain('3 行目')
  })
})
