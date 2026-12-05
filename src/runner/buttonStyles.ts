// #runBtn / #runModeBtn の className。runner/index.ts と node環境のテストの両方から
// 副作用のないモジュールとして参照できるよう、Monaco 等を読み込む index.ts から分離している。
// 実行ボタンは「本体 + ▾（実行の種類を選ぶ）」の 2 つ組で、左右の角丸を分けて 1 つに見せる。
const BASE = 'flex items-center whitespace-nowrap shrink-0 text-[11px] font-bold transition-colors cursor-pointer border disabled:opacity-50 disabled:cursor-not-allowed'
const RUN_COLORS = 'bg-accent text-accent-ink border-accent enabled:hover:bg-accent-ink enabled:hover:text-accent'
const STOP_COLORS = 'bg-danger text-white border-danger enabled:hover:bg-white enabled:hover:text-danger'

export const RUN_STYLE = `${BASE} gap-1.5 pl-3 pr-2.5 py-1 rounded-l-md ${RUN_COLORS}`
export const STOP_STYLE = `${BASE} gap-1.5 pl-3 pr-2.5 py-1 rounded-l-md ${STOP_COLORS}`
export const RUN_MODE_BTN_STYLE = `${BASE} px-1.5 py-1 rounded-r-md border-l-0 ${RUN_COLORS}`
export const STOP_MODE_BTN_STYLE = `${BASE} px-1.5 py-1 rounded-r-md border-l-0 ${STOP_COLORS}`
