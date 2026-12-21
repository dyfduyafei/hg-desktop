import { create } from 'zustand'
import {
  DEFAULT_FEED_GROUP_ORDER,
  FEED_GROUPS,
  type FeedGroupDef,
  type FeedGroupKey,
} from './feedGroups'

/**
 * 推荐流分组配置：排序 + 启停。结构与 navConfig 保持一致：
 * - order 含被隐藏项，重新启用时回到原位置；
 * - 至少保留一个启用分组（store 与设置 UI 双重兜底）；
 * - 加载时与代码最新分组合并：新增项补末尾、已下线项丢弃。
 */

const STORAGE_KEY = 'hg-desktop.feedGroupConfig.v1'

const VALID = new Set<FeedGroupKey>(FEED_GROUPS.map((g) => g.key))

interface Persisted {
  order?: unknown
  hidden?: unknown
}

function normalizeOrder(raw: unknown): FeedGroupKey[] {
  const saved = Array.isArray(raw)
    ? raw.filter((x): x is FeedGroupKey => typeof x === 'string' && VALID.has(x as FeedGroupKey))
    : []
  const known = new Set(saved)
  const merged = [...saved]
  for (const key of DEFAULT_FEED_GROUP_ORDER) {
    if (!known.has(key)) merged.push(key)
  }
  return merged
}

function normalizeHidden(raw: unknown, order: FeedGroupKey[]): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (VALID.has(k as FeedGroupKey) && v === true) out[k] = true
    }
  }
  const enabledCount = order.filter((k) => !out[k]).length
  if (enabledCount === 0) return {}
  return out
}

function load(): { order: FeedGroupKey[]; hidden: Record<string, boolean> } {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Persisted
    const order = normalizeOrder(raw.order)
    return { order, hidden: normalizeHidden(raw.hidden, order) }
  } catch {
    return { order: [...DEFAULT_FEED_GROUP_ORDER], hidden: {} }
  }
}

function persist(order: FeedGroupKey[], hidden: Record<string, boolean>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ order, hidden }))
  } catch {
    /* ignore */
  }
}

interface FeedGroupConfigState {
  order: FeedGroupKey[]
  hidden: Record<string, boolean>
  setEnabled: (key: FeedGroupKey, enabled: boolean) => void
  move: (key: FeedGroupKey, direction: -1 | 1) => void
  reorder: (from: FeedGroupKey, to: FeedGroupKey) => void
  reset: () => void
}

const initial = load()

export const useFeedGroupConfig = create<FeedGroupConfigState>((set, get) => ({
  order: initial.order,
  hidden: initial.hidden,

  setEnabled: (key, enabled) => {
    const { order, hidden } = get()
    if (!VALID.has(key)) return
    let nextHidden: Record<string, boolean>
    if (enabled) {
      if (!hidden[key]) return
      nextHidden = { ...hidden }
      delete nextHidden[key]
    } else {
      const enabledCount = order.filter((k) => !hidden[k]).length
      if (!hidden[key] && enabledCount <= 1) return
      nextHidden = { ...hidden, [key]: true }
    }
    persist(order, nextHidden)
    set({ hidden: nextHidden })
  },

  move: (key, direction) => {
    const order = [...get().order]
    const i = order.indexOf(key)
    const j = i + direction
    if (i < 0 || j < 0 || j >= order.length) return
    ;[order[i], order[j]] = [order[j], order[i]]
    persist(order, get().hidden)
    set({ order })
  },

  reorder: (from, to) => {
    if (from === to) return
    const order = [...get().order]
    const fi = order.indexOf(from)
    const ti = order.indexOf(to)
    if (fi < 0 || ti < 0) return
    order.splice(fi, 1)
    order.splice(ti, 0, from)
    persist(order, get().hidden)
    set({ order })
  },

  reset: () => {
    const order = [...DEFAULT_FEED_GROUP_ORDER]
    const hidden: Record<string, boolean> = {}
    persist(order, hidden)
    set({ order, hidden })
  },
}))

/** 按用户顺序返回当前启用的分组定义。 */
export function selectVisibleFeedGroups(
  order: FeedGroupKey[],
  hidden: Record<string, boolean>,
): FeedGroupDef[] {
  return order
    .filter((key) => !hidden[key])
    .map((key) => FEED_GROUPS.find((g) => g.key === key))
    .filter((g): g is FeedGroupDef => Boolean(g))
}
