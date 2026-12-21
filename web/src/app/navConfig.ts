import { create } from 'zustand'
import { DEFAULT_NAV_ORDER, MAIN_NAV } from './nav'

/**
 * 侧栏导航的用户配置：排序 + 启停。
 *
 * - order 保存全部导航项（含被隐藏项）的排列，隐藏后再打开仍回到原位置；
 * - hidden 记录被关闭的项；至少保留一个启用项（UI 与 store 双重兜底）；
 * - 持久化到 localStorage，加载时与代码里的最新导航集合合并：
 *   新增的项补到末尾，已下线的项丢弃，避免旧版本数据导致缺项/脏 key。
 */

const STORAGE_KEY = 'hg-desktop.navConfig.v1'

const VALID = new Set(MAIN_NAV.map((n) => n.to))

interface Persisted {
  order?: unknown
  hidden?: unknown
}

function normalizeOrder(raw: unknown): string[] {
  const saved = Array.isArray(raw)
    ? raw.filter((x): x is string => typeof x === 'string' && VALID.has(x))
    : []
  const known = new Set(saved)
  const merged = [...saved]
  for (const to of DEFAULT_NAV_ORDER) {
    if (!known.has(to)) merged.push(to)
  }
  return merged
}

function normalizeHidden(raw: unknown, order: string[]): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (VALID.has(k) && v === true) out[k] = true
    }
  }
  // 兜底：不允许全部隐藏；若历史数据/异常导致全关，恢复默认全启用。
  const enabledCount = order.filter((to) => !out[to]).length
  if (enabledCount === 0) return {}
  return out
}

function load(): { order: string[]; hidden: Record<string, boolean> } {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Persisted
    const order = normalizeOrder(raw.order)
    return { order, hidden: normalizeHidden(raw.hidden, order) }
  } catch {
    return { order: [...DEFAULT_NAV_ORDER], hidden: {} }
  }
}

function persist(order: string[], hidden: Record<string, boolean>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ order, hidden }))
  } catch {
    /* 隐私模式等场景忽略，仅当前会话生效 */
  }
}

interface NavConfigState {
  /** 全部导航项的排列（含隐藏项） */
  order: string[]
  /** 被隐藏的导航项 */
  hidden: Record<string, boolean>
  /** 启用 / 停用某一项；停用最后一个启用项会被忽略 */
  setEnabled: (to: string, enabled: boolean) => void
  /** 上移 / 下移一位 */
  move: (to: string, direction: -1 | 1) => void
  /** 拖拽排序：把 from 移到 to 当前所在位置 */
  reorder: (from: string, to: string) => void
  /** 恢复默认顺序并全部启用 */
  reset: () => void
}

const initial = load()

export const useNavConfig = create<NavConfigState>((set, get) => ({
  order: initial.order,
  hidden: initial.hidden,

  setEnabled: (to, enabled) => {
    const { order, hidden } = get()
    if (!VALID.has(to)) return
    let nextHidden: Record<string, boolean>
    if (enabled) {
      if (!hidden[to]) return
      nextHidden = { ...hidden }
      delete nextHidden[to]
    } else {
      const enabledCount = order.filter((t) => !hidden[t]).length
      // 至少保留一个可见入口，避免侧栏整个空掉。
      if (!hidden[to] && enabledCount <= 1) return
      nextHidden = { ...hidden, [to]: true }
    }
    persist(order, nextHidden)
    set({ hidden: nextHidden })
  },

  move: (to, direction) => {
    const order = [...get().order]
    const i = order.indexOf(to)
    const j = i + direction
    if (i < 0 || j < 0 || j >= order.length) return
    ;[order[i], order[j]] = [order[j], order[i]]
    persist(order, get().hidden)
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
    persist(order, get().hidden)
    set({ order })
  },

  reset: () => {
    const order = [...DEFAULT_NAV_ORDER]
    const hidden: Record<string, boolean> = {}
    persist(order, hidden)
    set({ order, hidden })
  },
}))

/** 当前应渲染的导航项（已过滤隐藏项、按用户顺序、解析为完整 NavItem）。 */
export function selectVisibleNav(
  order: string[],
  hidden: Record<string, boolean>,
) {
  return order
    .filter((to) => !hidden[to])
    .map((to) => MAIN_NAV.find((n) => n.to === to))
    .filter((n): n is (typeof MAIN_NAV)[number] => Boolean(n))
}
