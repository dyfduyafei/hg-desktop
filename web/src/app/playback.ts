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
// 倍速 / 自动连播沿用旧工程 key 与默认值（旧版默认 1.25×、连播开）
const RATE_KEY = 'hongguo.rate'
const AUTO_NEXT_KEY = 'hongguo.autoNext'
const MAX_ENTRIES = 500

export const PLAY_RATES = [0.75, 1, 1.25, 1.5, 2] as const
export type PlayRate = (typeof PLAY_RATES)[number]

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

/* ---------- 按剧记录最近看到第几集（跨清晰度/episode_id 变化也能定位集号） ---------- */

const LAST_EP_KEY = 'hg.play.lastEp'

interface LastEpEntry {
  n: number
  at: number
}

function readLastEpMap(): Record<string, LastEpEntry> {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST_EP_KEY) || '{}')
    return raw && typeof raw === 'object' ? (raw as Record<string, LastEpEntry>) : {}
  } catch {
    return {}
  }
}

/** 最近播放的集号（1 基）；没有记录返回 0 */
export function loadLastEpisode(seriesId: string): number {
  if (!seriesId) return 0
  const n = readLastEpMap()[seriesId]?.n
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

export function saveLastEpisode(seriesId: string, episodeNumber: number) {
  if (!seriesId || !Number.isFinite(episodeNumber) || episodeNumber <= 0) return
  const all = readLastEpMap()
  all[seriesId] = { n: Math.floor(episodeNumber), at: Date.now() }
  const keys = Object.keys(all)
  if (keys.length > MAX_ENTRIES) {
    for (const k of keys.slice(0, keys.length - MAX_ENTRIES)) delete all[k]
  }
  try {
    localStorage.setItem(LAST_EP_KEY, JSON.stringify(all))
  } catch {
    /* ignore */
  }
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

export function loadRate(): PlayRate {
  const r = Number(localStorage.getItem(RATE_KEY))
  return (PLAY_RATES as readonly number[]).includes(r) ? (r as PlayRate) : 1.25
}

export function saveRate(r: number) {
  try {
    localStorage.setItem(RATE_KEY, String(r))
  } catch {
    /* ignore */
  }
}

export function loadAutoNext(): boolean {
  // 旧版默认开：只有显式存了 '0' 才关
  return localStorage.getItem(AUTO_NEXT_KEY) !== '0'
}

export function saveAutoNext(on: boolean) {
  try {
    localStorage.setItem(AUTO_NEXT_KEY, on ? '1' : '0')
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

/* ---------- 播放设置（0.1.8） ---------- */

const DEF_RATE_KEY = 'hg.play.defRate'
const DEF_QUALITY_KEY = 'hg.play.defQuality'
const HUD_HIDE_KEY = 'hg.play.hudHide'
const BOOST_KEY = 'hg.play.boost'
const BOOST_ON_KEY = 'hg.play.boostOn'

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback
}

/** 默认倍速：优先新 key，首次从旧的「上次倍速」迁移，再回落 1.25 */
export function loadDefRate(): number {
  const direct = localStorage.getItem(DEF_RATE_KEY)
  if (direct != null) return clampNum(direct, 0.5, 4, 1.25)
  const legacy = localStorage.getItem(RATE_KEY)
  if (legacy != null) return clampNum(legacy, 0.5, 4, 1.25)
  return 1.25
}
export function saveDefRate(r: number) {
  localStorage.setItem(DEF_RATE_KEY, String(r))
}

/** 默认清晰度：优先新 key，首次从旧清晰度偏好迁移 */
export function loadDefQuality(): Quality {
  const q = localStorage.getItem(DEF_QUALITY_KEY) || localStorage.getItem(QUALITY_KEY)
  return q === '360p' || q === '480p' || q === '540p' || q === '720p' || q === '1080p'
    ? q
    : '720p'
}
export function saveDefQuality(q: Quality) {
  localStorage.setItem(DEF_QUALITY_KEY, q)
}

/** 控件自动隐藏秒数，0 = 常显；默认 3 */
export function loadHudHide(): number {
  const raw = localStorage.getItem(HUD_HIDE_KEY)
  return raw == null ? 3 : clampNum(raw, 0, 10, 3)
}
export function saveHudHide(s: number) {
  localStorage.setItem(HUD_HIDE_KEY, String(s))
}

/** 浮层面板透明度（0–100，数值越大越透），默认 40。
    作用于播放设置 / 弹幕设置 / 倍速 / 清晰度 / 表情等向上弹出的面板，
    不含挤压式抽屉与全局设置页。 */
const PANEL_TRANSPARENCY_KEY = 'hg.play.panelTransparency'
export function loadPanelTransparency(): number {
  const raw = localStorage.getItem(PANEL_TRANSPARENCY_KEY)
  return raw == null ? 40 : clampNum(raw, 0, 100, 40)
}
export function savePanelTransparency(v: number) {
  localStorage.setItem(PANEL_TRANSPARENCY_KEY, String(v))
}

/** 长按画面的临时倍速（绝对速度），默认 3× */
export function loadBoostMul(): number {
  return clampNum(localStorage.getItem(BOOST_KEY), 2, 4, 3)
}
export function saveBoostMul(v: number) {
  localStorage.setItem(BOOST_KEY, String(v))
}

/** 长按倍速开关，默认开；只有显式存 '0' 才关 */
export function loadBoostOn(): boolean {
  return localStorage.getItem(BOOST_ON_KEY) !== '0'
}
export function saveBoostOn(on: boolean) {
  localStorage.setItem(BOOST_ON_KEY, on ? '1' : '0')
}

/** 默认静音起播：默认关；开启后每个新播放器实例以静音创建（也更易满足自动播放策略） */
const MUTED_DEFAULT_KEY = 'hg.play.mutedDefault'
export function loadMutedDefault(): boolean {
  return localStorage.getItem(MUTED_DEFAULT_KEY) === '1'
}
export function saveMutedDefault(on: boolean) {
  try {
    localStorage.setItem(MUTED_DEFAULT_KEY, on ? '1' : '0')
  } catch {
    /* ignore */
  }
}

/** 开发选项：显示布局参考线；默认关 */
export function loadGuides(): boolean {
  return localStorage.getItem('hg.dev.guides') === '1'
}
export function saveGuides(on: boolean) {
  localStorage.setItem('hg.dev.guides', on ? '1' : '0')
}

/** 开发选项：开启调试浮层（播放/加载详情）；默认关 */
export function loadDebug(): boolean {
  return localStorage.getItem('hg.dev.debug') === '1'
}
export function saveDebug(on: boolean) {
  localStorage.setItem('hg.dev.debug', on ? '1' : '0')
}

/** 开发选项：调试浮层详细程度；默认中等。设置页连点版本号后才会出现配置项。 */
export type DebugLevel = 'simple' | 'medium' | 'full'
const DEBUG_LEVEL_KEY = 'hg.play.debugLevel'
export function loadDebugLevel(): DebugLevel {
  const v = localStorage.getItem(DEBUG_LEVEL_KEY)
  return v === 'simple' || v === 'full' ? v : 'medium'
}
export function saveDebugLevel(level: DebugLevel) {
  localStorage.setItem(DEBUG_LEVEL_KEY, level)
}
