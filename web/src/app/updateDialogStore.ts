import { useSyncExternalStore } from 'react'
import {
  autoCheckOn,
  checkUpdate,
  getUpdatePromptMode,
  installUpdate,
  markNotified,
  setUpdatePromptMode,
  shouldNotify,
  type UpdateInfo,
  type UpdateProgress,
  type UpdatePromptMode,
} from './update'

export type UpdateDialogStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'restarting'
  | 'latest'
  | 'error'

export type UpdateDialogState = {
  open: boolean
  status: UpdateDialogStatus
  info: UpdateInfo | null
  progress: UpdateProgress | null
  speedBps: number
  etaSec: number | null
  error: string
  manual: boolean
  promptMode: UpdatePromptMode
}

const initialState: UpdateDialogState = {
  open: false,
  status: 'idle',
  info: null,
  progress: null,
  speedBps: 0,
  etaSec: null,
  error: '',
  manual: false,
  promptMode: getUpdatePromptMode(),
}

let state = initialState
const listeners = new Set<() => void>()

let lastSampleAt = 0
let lastSampleDone = 0
let speedEma = 0

function setState(patch: Partial<UpdateDialogState>) {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return state
}

export function useUpdateDialog() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function setPromptMode(mode: UpdatePromptMode) {
  setUpdatePromptMode(mode)
  setState({ promptMode: mode })
}

function resetSpeedMeter() {
  lastSampleAt = 0
  lastSampleDone = 0
  speedEma = 0
}

function recordProgress(p: UpdateProgress) {
  const now = performance.now()
  let speedBps = speedEma
  let etaSec: number | null = null

  if (p.phase === 'downloading' && p.done > 0) {
    if (lastSampleAt > 0 && now > lastSampleAt) {
      const dt = (now - lastSampleAt) / 1000
      const delta = p.done - lastSampleDone
      if (dt >= 0.1 && delta >= 0) {
        const instant = delta / dt
        speedEma = speedEma > 0 ? speedEma * 0.62 + instant * 0.38 : instant
        speedBps = speedEma
        lastSampleAt = now
        lastSampleDone = p.done
      }
    } else {
      lastSampleAt = now
      lastSampleDone = p.done
    }

    if (p.total > p.done && speedBps > 10 * 1024) {
      etaSec = (p.total - p.done) / speedBps
    }
  } else {
    speedBps = 0
  }

  const status: UpdateDialogStatus =
    p.phase === 'restarting' ? 'restarting' : p.phase === 'installing' ? 'installing' : 'downloading'

  setState({ progress: p, speedBps, etaSec, status })
}

export async function checkForUpdate(manual = true): Promise<UpdateInfo | null> {
  if (
    state.status === 'checking' ||
    state.status === 'downloading' ||
    state.status === 'installing' ||
    state.status === 'restarting'
  ) {
    return state.info
  }

  if (!manual && !autoCheckOn()) return null

  setState({
    open: manual,
    status: 'checking',
    error: '',
    manual,
    progress: null,
    speedBps: 0,
    etaSec: null,
  })

  try {
    const info = await checkUpdate()

    if (info.available && info.version) {
      const shouldAutoPopup = state.promptMode === 'dialog' && shouldNotify(info.version)
      if (manual || shouldAutoPopup) {
        markNotified(info.version)
        setState({ open: true, status: 'available', info, error: '' })
      } else {
        // 标题栏模式只保留可更新状态，由 TopBar 显示入口；同一版本已自动弹过也回到这个状态。
        setState({ open: false, status: 'available', info, error: '' })
      }
    } else {
      setState({
        open: manual,
        status: manual ? 'latest' : 'idle',
        info,
        error: '',
      })
    }
    return info
  } catch (error) {
    const message = String((error as Error)?.message || error).replace(/^Error:\s*/, '')
    if (manual) {
      setState({ open: true, status: 'error', error: message, info: null })
    } else {
      setState({ open: false, status: 'idle', error: message })
    }
    return null
  }
}

export function showUpdateDialog() {
  if (state.info?.available) {
    setState({ open: true, status: 'available', error: '' })
    return
  }
  void checkForUpdate(true)
}

export async function startInstall() {
  if (
    state.status === 'downloading' ||
    state.status === 'installing' ||
    state.status === 'restarting'
  ) {
    return
  }

  resetSpeedMeter()
  setState({
    open: true,
    status: 'downloading',
    error: '',
    progress: {
      done: 0,
      total: state.progress?.total ?? 0,
      percent: 0,
      installed: false,
      phase: 'downloading',
    },
    speedBps: 0,
    etaSec: null,
  })

  try {
    await installUpdate(recordProgress)
    setState({ status: 'restarting', etaSec: null })
  } catch (error) {
    const message = String((error as Error)?.message || error).replace(/^Error:\s*/, '')
    setState({ status: 'error', error: message, etaSec: null })
  }
}

export function dismissUpdateDialog() {
  if (
    state.status === 'downloading' ||
    state.status === 'installing' ||
    state.status === 'restarting'
  ) {
    return
  }
  setState({ open: false })
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  const mb = bytes / 1024 / 1024
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (mb < 1024) return `${mb >= 10 ? mb.toFixed(1) : mb.toFixed(2)} MB`
  return `${(mb / 1024).toFixed(2)} GB`
}

export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return ''
  return `${formatBytes(bytesPerSecond)}/s`
}

export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '正在估算剩余时间…'
  if (seconds <= 1) return '即将完成'
  if (seconds < 60) return `剩余约 ${Math.ceil(seconds)} 秒`
  const minutes = Math.floor(seconds / 60)
  const rest = Math.ceil(seconds % 60)
  if (minutes < 60) return rest === 60 || rest === 0 ? `剩余约 ${minutes} 分钟` : `剩余约 ${minutes} 分 ${rest} 秒`
  const hours = Math.floor(minutes / 60)
  return `剩余约 ${hours} 小时 ${minutes % 60} 分`
}
