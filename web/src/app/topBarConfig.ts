import { create } from 'zustand'

/**
 * 标题栏配置：
 * - brandVisible 控制左上角 Logo + 应用名；
 * - order/hidden 控制头像左侧的功能图标（更新状态胶囊属于临时任务，不参与排序）；
 * - 头像/登录胶囊固定最右，不进入此配置。
 */
export type TopBarActionKey = 'downloads' | 'theme' | 'settings' | 'pin' | 'moyu'

export const TOPBAR_ACTION_LABELS: Record<TopBarActionKey, string> = {
  downloads: '下载',
  theme: '主题切换',
  settings: '设置',
  pin: '窗口置顶',
  moyu: '摸鱼模式',
}

export const DEFAULT_TOPBAR_ACTION_ORDER: TopBarActionKey[] = [
  'downloads',
  'theme',
  'settings',
  'pin',
  'moyu',
]

/** 下载入口在左侧导航已有，标题栏默认收起；用户可手动打开。 */
export const DEFAULT_TOPBAR_HIDDEN: Partial<Record<TopBarActionKey, boolean>> = {
  downloads: true,
}

const STORAGE_KEY = 'hg-desktop.topbarConfig.v1'

interface Persisted {
  brandVisible?: unknown
  order?: unknown
  hidden?: unknown
}

function normalizeOrder(raw: unknown): TopBarActionKey[] {
  const valid = new Set(DEFAULT_TOPBAR_ACTION_ORDER)
  const saved = Array.isArray(raw)
    ? raw.filter((x): x is TopBarActionKey => typeof x === 'string' && valid.has(x as TopBarActionKey))
    : []
  const known = new Set(saved)
  const merged = [...saved]
  for (const key of DEFAULT_TOPBAR_ACTION_ORDER) {
    if (!known.has(key)) merged.push(key)
  }
  return merged
}

function normalizeHidden(raw: unknown): Record<TopBarActionKey, boolean> {
  const out = {} as Record<TopBarActionKey, boolean>
  for (const key of DEFAULT_TOPBAR_ACTION_ORDER) {
    out[key] = Boolean(DEFAULT_TOPBAR_HIDDEN[key])
  }
  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (DEFAULT_TOPBAR_ACTION_ORDER.includes(key as TopBarActionKey)) {
        out[key as TopBarActionKey] = value === true
      }
    }
  }
  return out
}

function load(): {
  brandVisible: boolean
  order: TopBarActionKey[]
  hidden: Record<TopBarActionKey, boolean>
} {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Persisted
    return {
      brandVisible: raw.brandVisible !== false,
      order: normalizeOrder(raw.order),
      hidden: normalizeHidden(raw.hidden),
    }
  } catch {
    return {
      brandVisible: true,
      order: [...DEFAULT_TOPBAR_ACTION_ORDER],
      hidden: normalizeHidden(null),
    }
  }
}

function persist(state: {
  brandVisible: boolean
  order: TopBarActionKey[]
  hidden: Record<TopBarActionKey, boolean>
}) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    /* 隐私模式等场景仅当前会话生效 */
  }
}

interface TopBarConfigState {
  brandVisible: boolean
  order: TopBarActionKey[]
  hidden: Record<TopBarActionKey, boolean>
  setBrandVisible: (visible: boolean) => void
  setEnabled: (key: TopBarActionKey, enabled: boolean) => void
  move: (key: TopBarActionKey, direction: -1 | 1) => void
  reorder: (from: TopBarActionKey, to: TopBarActionKey) => void
  reset: () => void
}

const initial = load()

export const useTopBarConfig = create<TopBarConfigState>((set, get) => ({
  ...initial,

  setBrandVisible: (brandVisible) => {
    const next = { ...get(), brandVisible }
    persist(next)
    set({ brandVisible })
  },

  setEnabled: (key, enabled) => {
    const hidden = { ...get().hidden, [key]: !enabled }
    persist({ ...get(), hidden })
    set({ hidden })
  },

  move: (key, direction) => {
    const order = [...get().order]
    const i = order.indexOf(key)
    const j = i + direction
    if (i < 0 || j < 0 || j >= order.length) return
    ;[order[i], order[j]] = [order[j], order[i]]
    persist({ ...get(), order })
    set({ order })
  },

  reorder: (from, to) => {
    if (from === to) return
    const order = [...get().order]
    const fromIdx = order.indexOf(from)
    const toIdx = order.indexOf(to)
    if (fromIdx < 0 || toIdx < 0) return
    order.splice(fromIdx, 1)
    order.splice(toIdx, 0, from)
    persist({ ...get(), order })
    set({ order })
  },

  reset: () => {
    const brandVisible = true
    const order = [...DEFAULT_TOPBAR_ACTION_ORDER]
    const hidden = normalizeHidden(null)
    persist({ brandVisible, order, hidden })
    set({ brandVisible, order, hidden })
  },
}))
