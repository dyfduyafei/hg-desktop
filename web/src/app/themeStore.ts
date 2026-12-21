import { create } from 'zustand'

export type ThemeMode = 'light' | 'dark' | 'auto'
export type ResolvedTheme = 'light' | 'dark'

const KEY = 'hg-theme'
const mq = window.matchMedia('(prefers-color-scheme: dark)')

function systemTheme(): ResolvedTheme {
  return mq.matches ? 'dark' : 'light'
}

function readMode(): ThemeMode {
  const saved = localStorage.getItem(KEY)
  if (saved === 'light' || saved === 'dark' || saved === 'auto') return saved
  // 旧版本只在手动切换后写入 light/dark；从未写入时跟随系统，等价于自动。
  return 'auto'
}

function resolve(mode: ThemeMode): ResolvedTheme {
  return mode === 'auto' ? systemTheme() : mode
}

/** 模块加载即写 data-theme，避免首屏主题闪烁 */
const initialMode = readMode()
const initialTheme = resolve(initialMode)
document.documentElement.dataset.theme = initialTheme

interface ThemeState {
  /** 用户选择：浅色 / 深色 / 跟随系统 */
  mode: ThemeMode
  /** 实际生效主题（auto 时为系统当前值），供图标与样式判断 */
  theme: ResolvedTheme
  setMode: (mode: ThemeMode) => void
  /** 顶栏快捷切换：在当前实际主题基础上切到相反的手动模式 */
  toggle: () => void
}

function apply(mode: ThemeMode): ResolvedTheme {
  const theme = resolve(mode)
  localStorage.setItem(KEY, mode)
  document.documentElement.dataset.theme = theme
  return theme
}

export const useTheme = create<ThemeState>((set, get) => ({
  mode: initialMode,
  theme: initialTheme,
  setMode: (mode) => {
    const theme = apply(mode)
    set({ mode, theme })
  },
  toggle: () => {
    const next: ResolvedTheme = get().theme === 'dark' ? 'light' : 'dark'
    const theme = apply(next)
    // 顶栏手动一切，即从「自动」转为明确的浅色/深色选择
    set({ mode: next, theme })
  },
}))

// 系统外观变化时，仅在「自动」模式下实时跟随；手动模式不被系统切换打断。
mq.addEventListener('change', (e) => {
  if (useTheme.getState().mode !== 'auto') return
  const theme: ResolvedTheme = e.matches ? 'dark' : 'light'
  document.documentElement.dataset.theme = theme
  useTheme.setState({ theme })
})
