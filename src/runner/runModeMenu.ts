import type { RunMode } from './runMode'

export interface RunModeMenuElements {
  readonly toggleBtn: HTMLButtonElement
  readonly menu: HTMLElement
}

export interface RunModeMenu {
  // 選択中の種類をメニューのチェック表示に反映する
  setMode: (mode: RunMode) => void
  close: () => void
}

// 実行ボタン右の ▾ から開く「実行の種類」メニュー。開閉と選択の通知だけを担当する
export function initRunModeMenu(
  { toggleBtn, menu }: RunModeMenuElements,
  onSelect: (mode: RunMode) => void,
): RunModeMenu {
  const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[data-run-mode]'))

  const close = (): void => {
    menu.hidden = true
    toggleBtn.setAttribute('aria-expanded', 'false')
  }
  const open = (): void => {
    menu.hidden = false
    toggleBtn.setAttribute('aria-expanded', 'true')
  }

  toggleBtn.addEventListener('click', event => {
    event.stopPropagation()
    if (menu.hidden) open()
    else close()
  })

  for (const item of items) {
    item.addEventListener('click', () => {
      onSelect(item.dataset.runMode === 'trace' ? 'trace' : 'normal')
      close()
    })
  }

  // メニューの外を押す・Escape で閉じる
  document.addEventListener('click', event => {
    if (!menu.hidden && !menu.contains(event.target as Node)) close()
  })
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !menu.hidden) {
      close()
      toggleBtn.focus()
    }
  })

  return {
    setMode(mode) {
      for (const item of items) {
        const selected = item.dataset.runMode === mode
        item.setAttribute('aria-checked', String(selected))
        item.querySelector<HTMLElement>('[data-run-mode-check]')?.classList.toggle('invisible', !selected)
      }
    },
    close,
  }
}
