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

/** 同一个新版本只弹一次提示 */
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

export type UpdateProgress = { done: number; total: number; percent: number; installed: boolean }

/** 下载安装：进度靠轮询 update_progress，装完客户端会自己重启 */
export async function installUpdate(onProgress?: (p: UpdateProgress) => void): Promise<void> {
  const api = internals()
  if (!api) throw new Error('浏览器预览里不支持安装更新，请在客户端里操作')

  let timer = 0
  if (onProgress) {
    const poll = async () => {
      try {
        const [done, total, installed] = (await api.invoke('update_progress')) as [
          number,
          number,
          boolean,
        ]
        const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
        onProgress({ done, total, percent, installed })
      } catch {
        /* 客户端正要重启时会调用失败，忽略 */
      }
    }
    timer = window.setInterval(poll, 500)
    void poll()
  }

  try {
    await api.invoke('update_install', {})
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

/** 启动时的静默检查：只记录结果，不自动装（自动安装默认关） */
export async function silentCheck(): Promise<UpdateInfo | null> {
  if (!isDesktop() || !autoCheckOn()) return null
  try {
    return await checkUpdate()
  } catch {
    return null
  }
}
