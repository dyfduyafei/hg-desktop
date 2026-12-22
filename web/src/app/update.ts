/**
 * 在线更新：桌面端走 Tauri updater（Rust 侧 update_check / update_install / update_progress 三个命令），
 * 浏览器预览里没有更新能力，要说清楚，不能让用户点了没反应。
 *
 * 更新源是 GitHub Release 的 latest.json（tauri.conf.json 的 plugins.updater.endpoints），
 * 签名公钥也在那里；前端只负责触发和展示。
 */

const AUTO_CHECK_KEY = 'hg.update.autoCheck'
const LAST_KEY = 'hg.update.last'
const NOTIFIED_KEY = 'hg.update.notified'
const PROMPT_MODE_KEY = 'hg.update.promptMode'

export type UpdatePromptMode = 'dialog' | 'badge'

export type UpdateInfo = {
  available: boolean
  current: string
  version?: string | null
  notes?: string | null
}

export type UpdateRecord = {
  at: number
  state: 'latest' | 'available' | 'error'
  version?: string | null
  notes?: string | null
  error?: string
}

export type UpdatePhase = 'downloading' | 'downloaded' | 'installing' | 'restarting'

export type UpdateProgress = {
  done: number
  total: number
  percent: number
  installed: boolean
  phase: UpdatePhase
}

type Internals = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> }

const internals = () =>
  (window as unknown as { __TAURI_INTERNALS__?: Internals }).__TAURI_INTERNALS__ ?? null

export const isDesktop = () => Boolean(internals())

/** 构建时注入的版本号（跟 src-tauri/tauri.conf.json 同一个号），浏览器预览也用它 */
export const BUILD_VERSION: string =
  typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0'

/** 启动时自动查一次（默认开，只查不装） */
export const autoCheckOn = () => localStorage.getItem(AUTO_CHECK_KEY) !== '0'
export const setAutoCheck = (v: boolean) => localStorage.setItem(AUTO_CHECK_KEY, v ? '1' : '0')

/** 发现新版本后的提醒方式：自动弹窗，或只在标题栏显示入口。 */
/** 默认只在标题栏提示，不打断当前操作；想要弹窗的用户可在设置里改。 */
export const getUpdatePromptMode = (): UpdatePromptMode =>
  localStorage.getItem(PROMPT_MODE_KEY) === 'dialog' ? 'dialog' : 'badge'

export const setUpdatePromptMode = (mode: UpdatePromptMode) =>
  localStorage.setItem(PROMPT_MODE_KEY, mode)

export function readLastCheck(): UpdateRecord | null {
  try {
    const raw = localStorage.getItem(LAST_KEY)
    return raw ? (JSON.parse(raw) as UpdateRecord) : null
  } catch {
    return null
  }
}

function writeLastCheck(rec: UpdateRecord) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify(rec))
  } catch {
    /* 存不下就算了，不影响更新本身 */
  }
}

/** 同一个新版本只自动弹一次；手动检查不受这个标记限制 */
export function shouldNotify(version?: string | null) {
  if (!version) return false
  if (localStorage.getItem(NOTIFIED_KEY) === version) return false
  return true
}

export function markNotified(version?: string | null) {
  if (version) localStorage.setItem(NOTIFIED_KEY, version)
}

export async function checkUpdate(): Promise<UpdateInfo> {
  const api = internals()
  if (!api) throw new Error('浏览器预览里不支持检查更新，请在客户端里操作')
  try {
    const info = (await api.invoke('update_check', {})) as UpdateInfo
    writeLastCheck({
      at: Date.now(),
      state: info.available ? 'available' : 'latest',
      version: info.version ?? null,
      notes: info.notes ?? null,
    })
    return info
  } catch (err) {
    writeLastCheck({ at: Date.now(), state: 'error', error: String(err) })
    throw err
  }
}

function normalizeProgress(raw: unknown): UpdateProgress {
  // 兼容早期 Rust 返回的 (done, total, installed) 三元组。
  if (Array.isArray(raw)) {
    const [done = 0, total = 0, installed = false] = raw as [number, number, boolean]
    const phase: UpdatePhase = installed ? 'restarting' : 'downloading'
    return {
      done,
      total,
      installed,
      phase,
      percent: total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0,
    }
  }

  const p = (raw ?? {}) as Partial<UpdateProgress>
  const done = Number(p.done ?? 0) || 0
  const total = Number(p.total ?? 0) || 0
  const installed = Boolean(p.installed)
  const phase: UpdatePhase =
    p.phase === 'installing' || p.phase === 'restarting' || p.phase === 'downloaded'
      ? p.phase
      : installed
        ? 'restarting'
        : 'downloading'

  return {
    done,
    total,
    installed,
    phase,
    percent:
      total > 0
        ? Math.min(100, Math.round((done / total) * 100))
        : phase === 'installing' || phase === 'restarting' || phase === 'downloaded'
          ? 100
          : 0,
  }
}

/** 下载安装：进度靠轮询 update_progress，装完客户端会自己重启 */
export async function installUpdate(onProgress?: (p: UpdateProgress) => void): Promise<void> {
  const api = internals()
  if (!api) throw new Error('浏览器预览里不支持安装更新，请在客户端里操作')

  let timer = 0
  if (onProgress) {
    const poll = async () => {
      try {
        const raw = await api.invoke('update_progress')
        onProgress(normalizeProgress(raw))
      } catch {
        /* 客户端正要重启时 IPC 会失败，忽略 */
      }
    }
    timer = window.setInterval(poll, 250)
    void poll()
  }

  try {
    await api.invoke('update_install', {})
  } finally {
    if (timer) window.clearInterval(timer)
  }
}

/** 仅下载并校验更新包，不立即安装；进度靠轮询 update_progress。 */
export async function downloadUpdate(onProgress?: (p: UpdateProgress) => void): Promise<void> {
  const api = internals()
  if (!api) throw new Error('浏览器预览里不支持下载更新，请在客户端里操作')

  let timer = 0
  if (onProgress) {
    const poll = async () => {
      try {
        const raw = await api.invoke('update_progress')
        onProgress(normalizeProgress(raw))
      } catch {
        /* 下载过程中 IPC 偶发失败时忽略，下一次轮询继续 */
      }
    }
    timer = window.setInterval(poll, 250)
    void poll()
  }

  try {
    await api.invoke('update_download', {})
    if (onProgress) {
      onProgress(normalizeProgress(await api.invoke('update_progress')))
    }
  } finally {
    if (timer) window.clearInterval(timer)
  }
}

/** 安装已经通过 update_download 下载好的更新包，随后由原生侧重启。 */
export async function installDownloadedUpdate(
  onProgress?: (p: UpdateProgress) => void,
): Promise<void> {
  const api = internals()
  if (!api) throw new Error('浏览器预览里不支持安装更新，请在客户端里操作')

  let timer = 0
  if (onProgress) {
    const poll = async () => {
      try {
        const raw = await api.invoke('update_progress')
        onProgress(normalizeProgress(raw))
      } catch {
        /* 客户端正要重启时 IPC 会失败，忽略 */
      }
    }
    timer = window.setInterval(poll, 250)
    void poll()
  }

  try {
    await api.invoke('update_install_downloaded', {})
  } finally {
    if (timer) window.clearInterval(timer)
  }
}

/** 打开设置页时用的「上次检查」文案 */
export function formatAgo(ts: number): string {
  const sec = Math.max(0, (Date.now() - ts) / 1000)
  if (sec < 60) return '刚刚'
  if (sec < 3600) return `${Math.round(sec / 60)} 分钟前`
  if (sec < 86400) return `${Math.round(sec / 3600)} 小时前`
  return `${Math.round(sec / 86400)} 天前`
}

/** 启动时的静默检查：只返回结果，是否弹窗由 UI 状态层决定 */
export async function silentCheck(): Promise<UpdateInfo | null> {
  if (!isDesktop() || !autoCheckOn()) return null
  try {
    return await checkUpdate()
  } catch {
    return null
  }
}
