import { useEffect, useState } from 'react'

/**
 * 预约记录（本地）。
 *
 * 红果 App 的「预约」写接口还没定位到（内核只有 /reading/user/subscribe/delete/v，
 * 没有 add），旧工程也是同样处理：点预约先记在本机 localStorage，刷新、重启都在。
 * 等写接口接上后，这里换成 /api/... 调用即可，组件不用改。
 */
export type ReservedItem = {
  /** 预约时间（毫秒），列表按它倒序 */
  at: number
  title: string
  cover?: string
  /** 「预计12月25日上线」这类档期文案 */
  note?: string
}

const KEY = 'hg.reserve.v1'

function readAll(): Record<string, ReservedItem> {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return {}
    const obj = JSON.parse(raw) as Record<string, ReservedItem>
    return obj && typeof obj === 'object' ? obj : {}
  } catch {
    return {}
  }
}

let cache: Record<string, ReservedItem> | null = null
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((fn) => fn())
}

function write(next: Record<string, ReservedItem>) {
  cache = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // 隐私模式/配额满：内存里照样生效，不弹窗
  }
  emit()
}

export function reservedAll(): Record<string, ReservedItem> {
  if (!cache) cache = readAll()
  return cache
}

export function isReserved(id?: string): boolean {
  return !!id && !!reservedAll()[id]
}

/** 切一条预约，返回切换后的状态（true=现在已预约） */
export function toggleReserve(id: string, info: Omit<ReservedItem, 'at'>): boolean {
  const next = { ...reservedAll() }
  const on = !next[id]
  if (on) next[id] = { ...info, at: Date.now() }
  else delete next[id]
  write(next)
  return on
}

/** 组件里用：返回整张预约表，任何一处切换都会同步刷新 */
export function useReserved(): Record<string, ReservedItem> {
  const [map, setMap] = useState<Record<string, ReservedItem>>(() => reservedAll())
  useEffect(() => {
    const fn = () => setMap({ ...reservedAll() })
    listeners.add(fn)
    // 别的窗口/Tab 改了也要跟上
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY) {
        cache = null
        fn()
      }
    }
    window.addEventListener('storage', onStorage)
    fn()
    return () => {
      listeners.delete(fn)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  return map
}
