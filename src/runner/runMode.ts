// 実行ボタンの「種類」（通常実行 / ステップ実行）。DOM に触れない部分だけをここに置く
export type RunMode = 'normal' | 'trace'

export interface RunModeInfo {
  readonly label: string
  readonly icon: string
  readonly title: string
}

export const RUN_MODES: Record<RunMode, RunModeInfo> = {
  normal: { label: '実行', icon: 'play', title: 'コードを最後まで実行する' },
  trace: { label: 'ステップ実行', icon: 'shoe-prints', title: '1行ずつ実行して変数の変化を確認する' },
}

export const RUN_MODE_STORAGE_KEY = 'narapy.runMode'

export function parseRunMode(value: string | null): RunMode {
  return value === 'trace' ? 'trace' : 'normal'
}

type RunModeStorage = Pick<Storage, 'getItem' | 'setItem'>

// プライベートブラウズ等で localStorage が使えなくても、実行ボタンは動くようにする
export function loadRunMode(storage: RunModeStorage = localStorage): RunMode {
  try {
    return parseRunMode(storage.getItem(RUN_MODE_STORAGE_KEY))
  } catch {
    return 'normal'
  }
}

export function saveRunMode(mode: RunMode, storage: RunModeStorage = localStorage): void {
  try {
    storage.setItem(RUN_MODE_STORAGE_KEY, mode)
  } catch {
    // 保存できなくても、このセッション中の切り替えは有効
  }
}
