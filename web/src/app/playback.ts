/**
 * 播放进度的本地存储。
 *
 * key 沿用旧工程（identifier 相同，WebView 数据目录一致，老用户的续播位置直接生效）：
 *   hongguo.progress      { [episodeId]: 秒 }
 *   hongguo.progress.dur  { [episodeId]: 总时长秒 }
 * 清晰度偏好是新工程自己的：hg.play.quality
 */
import type { Quality } from '../api'

const PROGRESS_KEY = 'hongguo.progress'
const DUR_KEY = 'hongguo.progress.dur'
const QUALITY_KEY = 'hg.play.quality'
const MAX_ENTRIES = 500

function readMap(key: string): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '{}')
    return raw && typeof raw === 'object' ? (raw as Record<string, number>) : {}
  } catch {
    return {}
  }
}

function writeMap(key: string, all: Record<string, number>) {
  // 简单上限：超出时按写入顺序删最早的一批（key 顺序即插入顺序）
  const keys = Object.keys(all)
  if (keys.length > MAX_ENTRIES) {
    for (const k of keys.slice(0, keys.length - MAX_ENTRIES)) delete all[k]
  }
  try {
    localStorage.setItem(key, JSON.stringify(all))
  } catch {
    /* 配额满 / 隐私模式：忽略 */
  }
}

export function loadPosition(episodeId: string): number {
  const t = readMap(PROGRESS_KEY)[episodeId]
  return Number.isFinite(t) && t > 3 ? t : 0
}

export function savePosition(episodeId: string, seconds: number) {
  if (!episodeId || !Number.isFinite(seconds) || seconds < 3) return
  const all = readMap(PROGRESS_KEY)
  all[episodeId] = Math.floor(seconds)
  writeMap(PROGRESS_KEY, all)
}

export function loadDuration(episodeId: string): number {
  const d = readMap(DUR_KEY)[episodeId]
  return Number.isFinite(d) && d > 0 ? d : 0
}

export function saveDuration(episodeId: string, seconds: number) {
  if (!episodeId || !Number.isFinite(seconds) || seconds <= 0) return
  const all = readMap(DUR_KEY)
  all[episodeId] = Math.round(seconds)
  writeMap(DUR_KEY, all)
}

export function loadQuality(): Quality {
  const q = localStorage.getItem(QUALITY_KEY)
  return q === '360p' || q === '480p' || q === '540p' || q === '720p' || q === '1080p'
    ? q
    : '720p'
}

export function saveQuality(q: Quality) {
  try {
    localStorage.setItem(QUALITY_KEY, q)
  } catch {
    /* ignore */
  }
}

/** 秒 → m:ss / h:mm:ss */
export function fmtClock(sec: number): string {
  const t = Math.max(0, Math.round(sec || 0))
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const r = t % 60
  const two = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`
}

/** 播放进度有变化时通知「我的-历史」等缓存页刷新 */
export const HISTORY_EVENT = 'hg:history-changed'

export function notifyHistoryChanged() {
  try {
    window.dispatchEvent(new Event(HISTORY_EVENT))
  } catch {
    /* ignore */
  }
}
