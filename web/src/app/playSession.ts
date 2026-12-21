import { useSyncExternalStore } from 'react'

/**
 * 全局播放会话（C：离开播放页后的应用内小窗 / 暂存进度卡片）。
 *
 * - enabled：总开关，默认关闭。关闭时离开 /play 维持原有“卸载并落盘”行为。
 * - mode：开启后的离开策略
 *   - watch：边逛边看，PlayPage 不卸载，由 AppShell 以 mini 浮层常驻；
 *   - resume：暂存进度，卸载播放器并生成一张可一键恢复的续播卡片。
 * - identity：当前播放的低频身份信息（剧/集/标题/封面/画幅），用于常驻层与恢复路由。
 * - card：resume 模式离开时写入的续播卡片数据（含进度）。
 *
 * 高频播放时间不进这个 store，避免 AppShell 与底层页面每秒重渲染；
 * 进度只在暂停/切集/定时同步/离开等节点由 PlayPage 落盘，离开时一次性带入卡片。
 */

export type LeaveMode = 'watch' | 'resume'

export interface PlayIdentity {
  seriesId: string
  epId: string
  epNumber: number
  title: string
  cover?: string
  /** 视频宽高比 width/height，用于 mini 卡片按比例 sizing */
  ratio?: number | null
}

export interface ResumeCard {
  seriesId: string
  epId: string
  epNumber: number
  title: string
  cover?: string
  current: number
  duration: number
  savedAt: number
}

interface SessionState {
  enabled: boolean
  mode: LeaveMode
  identity: PlayIdentity | null
  card: ResumeCard | null
}

const ENABLED_KEY = 'hg-desktop.bgPlay'
const MODE_KEY = 'hg-desktop.leaveMode'

function loadEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === '1'
  } catch {
    return false
  }
}

function loadMode(): LeaveMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'resume' ? 'resume' : 'watch'
  } catch {
    return 'watch'
  }
}

let state: SessionState = {
  enabled: loadEnabled(),
  mode: loadMode(),
  identity: null,
  card: null,
}

const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((fn) => fn())
}

function setState(patch: Partial<SessionState>) {
  state = { ...state, ...patch }
  emit()
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

function getSnapshot(): SessionState {
  return state
}

export function usePlaySession(): SessionState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** 非组件环境读取最新设置（PlayPage 卸载清理时用）。 */
export function getPlaySettings(): { enabled: boolean; mode: LeaveMode } {
  return { enabled: state.enabled, mode: state.mode }
}

export function setBgPlayEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(ENABLED_KEY, enabled ? '1' : '0')
  } catch {
    /* ignore */
  }
  setState({ enabled })
  if (!enabled) {
    // 关闭总开关：清掉悬浮身份与续播卡片，回到纯路由播放。
    setState({ identity: null, card: null })
  }
}

export function setLeaveMode(mode: LeaveMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode)
  } catch {
    /* ignore */
  }
  setState({ mode })
}

export function setPlayIdentity(identity: PlayIdentity | null): void {
  // 浅比较关键字段，避免 effect 抖动产生重复广播。
  const prev = state.identity
  if (
    prev &&
    identity &&
    prev.seriesId === identity.seriesId &&
    prev.epId === identity.epId &&
    prev.epNumber === identity.epNumber &&
    prev.title === identity.title &&
    prev.cover === identity.cover &&
    Math.round((prev.ratio ?? 0) * 1000) === Math.round((identity.ratio ?? 0) * 1000)
  ) {
    return
  }
  setState({ identity })
}

export function setResumeCard(card: ResumeCard | null): void {
  setState({ card })
}

export function clearResumeCard(): void {
  if (state.card) setState({ card: null })
}

/** 显式结束小窗/播放：清空身份与卡片，AppShell 据此卸载常驻播放层。 */
export function endPlaySession(): void {
  setState({ identity: null, card: null })
}
