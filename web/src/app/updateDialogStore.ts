import { useSyncExternalStore } from 'react'
import {
  autoCheckOn,
  BUILD_VERSION,
  checkUpdate,
  downloadUpdate,
  getUpdatePromptMode,
  installDownloadedUpdate,
  installUpdate,
  markNotified,
  setUpdatePromptMode,
  shouldNotify,
  type UpdateInfo,
  type UpdateProgress,
  type UpdatePromptMode,
} from './update'
import { isDebugBuild } from './buildInfo'

export type UpdateDialogStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'restarting'
  | 'latest'
  | 'error'

export type UpdateRetryAction = 'check' | 'download' | 'install' | 'restart'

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
  /** 失败后主按钮应重试的动作。 */
  retryAction?: UpdateRetryAction
  /** 仅开发环境的假更新演示：不调用真实更新器。 */
  demo?: boolean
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
let demoTimer: ReturnType<typeof setInterval> | null = null

function clearDemoTimer() {
  if (demoTimer !== null) {
    clearInterval(demoTimer)
    demoTimer = null
  }
}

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
    p.phase === 'restarting'
      ? 'restarting'
      : p.phase === 'installing'
        ? 'installing'
        : p.phase === 'downloaded'
          ? 'ready'
          : 'downloading'

  setState({ progress: p, speedBps, etaSec, status })
}

export async function checkForUpdate(manual = true): Promise<UpdateInfo | null> {
  if (
    state.status === 'checking' ||
    state.status === 'downloading' ||
    state.status === 'ready' ||
    state.status === 'installing' ||
    state.status === 'restarting'
  ) {
    return state.info
  }

  if (!manual) {
    if (!autoCheckOn() || (await isDebugBuild())) return null
  }

  clearDemoTimer()
  setState({
    open: manual,
    status: 'checking',
    error: '',
    manual,
    progress: null,
    speedBps: 0,
    etaSec: null,
    retryAction: undefined,
    demo: false,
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
      setState({
        open: true,
        status: 'error',
        error: message,
        info: null,
        retryAction: 'check',
      })
    } else {
      setState({ open: false, status: 'idle', error: message, retryAction: 'check' })
    }
    return null
  }
}

export function showUpdateDialog() {
  if (
    state.status === 'downloading' ||
    state.status === 'installing' ||
    state.status === 'restarting'
  ) {
    setState({ open: true })
    return
  }
  if (state.status === 'ready') {
    setState({ open: true, status: 'ready', error: '' })
    return
  }
  if (state.status === 'error') {
    setState({ open: true })
    return
  }
  if (state.info?.available) {
    setState({ open: true, status: 'available', error: '' })
    return
  }
  void checkForUpdate(true)
}

/** 仅开发环境使用：打开假更新弹窗，进度也全部在本地模拟。 */
export function showDemoUpdateDialog() {
  if (!import.meta.env.DEV) return
  clearDemoTimer()
  setState({
    open: true,
    status: 'available',
    info: {
      available: true,
      current: BUILD_VERSION,
      version: '1.0.3',
      notes: [
        '【界面演示】这是假更新数据，不会真实下载、安装或重启。',
        '',
        '· 标题栏更新入口改为浅色胶囊样式',
        '· 推荐流补充演员/角色信息',
        '· 优化 AI 内容声明与热评展示',
      ].join('\n'),
    },
    progress: null,
    speedBps: 0,
    etaSec: null,
    error: '',
    manual: true,
    promptMode: 'dialog',
    retryAction: undefined,
    demo: true,
  })
}

export async function startInstall() {
  if (
    state.status === 'downloading' ||
    state.status === 'installing' ||
    state.status === 'restarting'
  ) {
    return
  }

  if (state.demo) {
    resetSpeedMeter()
    clearDemoTimer()
    const total = 15.7 * 1024 * 1024
    let done = 0
    setState({
      open: true,
      status: 'downloading',
      error: '',
      progress: { done: 0, total, percent: 0, installed: false, phase: 'downloading' },
      speedBps: 0,
      etaSec: null,
    })

    demoTimer = setInterval(() => {
      done = Math.min(total, done + (0.35 + Math.random() * 0.75) * 1024 * 1024)
      recordProgress({
        done,
        total,
        percent: Math.round((done / total) * 100),
        installed: false,
        phase: 'downloading',
      })

      if (done < total) return
      clearDemoTimer()
      setState({
        status: 'installing',
        progress: { done: total, total, percent: 100, installed: false, phase: 'installing' },
        speedBps: 0,
        etaSec: null,
      })

      window.setTimeout(() => {
        if (!state.demo) return
        setState({
          status: 'restarting',
          progress: { done: total, total, percent: 100, installed: true, phase: 'restarting' },
        })
        window.setTimeout(() => {
          setState({
            open: false,
            status: 'idle',
            info: null,
            progress: null,
            speedBps: 0,
            etaSec: null,
            error: '',
            demo: false,
          })
        }, 1400)
      }, 1300)
    }, 110)
    return
  }

  resetSpeedMeter()
  setState({
    open: true,
    status: 'downloading',
    error: '',
    retryAction: 'install',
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

/** 后台下载：立即收起弹窗，下载状态由标题栏胶囊承接；下载完成后停在 ready，不自动安装。 */
export async function startBackgroundDownload() {
  if (
    state.status === 'downloading' ||
    state.status === 'installing' ||
    state.status === 'restarting'
  ) {
    return
  }

  const total = 15.7 * 1024 * 1024
  resetSpeedMeter()
  clearDemoTimer()
  setState({
    open: false,
    status: 'downloading',
    error: '',
    retryAction: 'download',
    progress: { done: 0, total, percent: 0, installed: false, phase: 'downloading' },
    speedBps: 0,
    etaSec: null,
  })

  if (state.demo) {
    let done = 0
    demoTimer = setInterval(() => {
      done = Math.min(total, done + (0.45 + Math.random() * 0.85) * 1024 * 1024)
      recordProgress({
        done,
        total,
        percent: Math.round((done / total) * 100),
        installed: false,
        phase: 'downloading',
      })
      if (done >= total) {
        clearDemoTimer()
        setState({
          open: false,
          status: 'ready',
          progress: { done: total, total, percent: 100, installed: false, phase: 'downloaded' },
          speedBps: 0,
          etaSec: null,
        })
      }
    }, 110)
    return
  }

  try {
    await downloadUpdate(recordProgress)
    setState({
      open: false,
      status: 'ready',
      progress: {
        done: state.progress?.total ?? total,
        total: state.progress?.total ?? total,
        percent: 100,
        installed: false,
        phase: 'downloaded',
      },
      speedBps: 0,
      etaSec: null,
    })
  } catch (error) {
    const message = String((error as Error)?.message || error).replace(/^Error:\s*/, '')
    setState({ open: true, status: 'error', error: message, etaSec: null })
  }
}

/** 安装已下载完成的更新包并重启；标题栏「重启更新」直接调用。 */
export async function restartDownloadedUpdate() {
  const canRetryInstall =
    state.status === 'ready' ||
    (state.status === 'error' && state.retryAction === 'restart')
  if (!canRetryInstall) return

  const total = state.progress?.total ?? 15.7 * 1024 * 1024
  setState({
    open: true,
    status: 'installing',
    error: '',
    retryAction: 'restart',
    progress: { done: total, total, percent: 100, installed: false, phase: 'installing' },
    speedBps: 0,
    etaSec: null,
  })

  if (state.demo) {
    window.setTimeout(() => {
      if (!state.demo) return
      setState({
        status: 'restarting',
        progress: { done: total, total, percent: 100, installed: true, phase: 'restarting' },
      })
      window.setTimeout(() => {
        setState({
          open: false,
          status: 'idle',
          info: null,
          progress: null,
          speedBps: 0,
          etaSec: null,
          error: '',
          demo: false,
        })
      }, 1400)
    }, 1200)
    return
  }

  try {
    await installDownloadedUpdate(recordProgress)
    setState({ status: 'restarting', etaSec: null })
  } catch (error) {
    const message = String((error as Error)?.message || error).replace(/^Error:\s*/, '')
    setState({ open: true, status: 'error', error: message, etaSec: null })
  }
}

/** 错误弹窗主按钮：按失败前所处阶段重试，避免安装失败时盲目重新下载。 */
export function retryUpdateAction() {
  if (state.retryAction === 'download') return startBackgroundDownload()
  if (state.retryAction === 'restart') return restartDownloadedUpdate()
  if (state.retryAction === 'check') return checkForUpdate(true)
  return startInstall()
}

export function dismissUpdateDialog() {
  // 下载中允许收起：下载任务继续，标题栏显示进度；安装/重启阶段不能中断。
  if (state.status === 'installing' || state.status === 'restarting') return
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
