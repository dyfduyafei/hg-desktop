import { create } from 'zustand'

export type Theme = 'light' | 'dark'
const KEY = 'hg-theme'

function initialTheme(): Theme {
  const saved = localStorage.getItem(KEY)
  if (saved === 'light' || saved === 'dark') return saved
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

/** 模块加载即写 data-theme，避免首屏主题闪烁 */
const initial = initialTheme()
document.documentElement.dataset.theme = initial

interface ThemeState {
  theme: Theme
  toggle: () => void
}

export const useTheme = create<ThemeState>((set, get) => ({
  theme: initial,
  toggle: () => {
    const next: Theme = get().theme === 'dark' ? 'light' : 'dark'
    localStorage.setItem(KEY, next)
    document.documentElement.dataset.theme = next
    set({ theme: next })
  },
}))
