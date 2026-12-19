/**
 * 本地内核（Go sidecar）的接口层。
 * 内核地址由 Rust 端在启动时拿到 `HONGGUO_CORE_READY http://127.0.0.1:PORT` 后保存，
 * 前端通过 `core_url` 命令取。浏览器预览时没有内核，退回 8791（方便对着旧内核调界面）。
 */
let base: string | null = null
let pending: Promise<string> | null = null

const DEV_CORE = 'http://127.0.0.1:8791'

async function invokeCore(): Promise<string | null> {
  const internals = (window as unknown as {
    __TAURI_INTERNALS__?: { invoke: (cmd: string) => Promise<unknown> }
  }).__TAURI_INTERNALS__
  if (!internals) return null
  try {
    const url = await internals.invoke('core_url')
    return typeof url === 'string' && url ? url : null
  } catch {
    return null
  }
}

/** 内核起得比界面慢，这里带重试地等它（最多 ~15s） */
export function coreUrl(): Promise<string> {
  if (base) return Promise.resolve(base)
  if (!pending) {
    pending = (async () => {
      for (let i = 0; i < 60; i += 1) {
        const url = await invokeCore()
        if (url) return (base = url)
        if (!(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) {
          return (base = DEV_CORE)
        }
        await new Promise((r) => setTimeout(r, 250))
      }
      throw new Error('内核还没就绪')
    })()
  }
  return pending
}

async function get<T>(path: string): Promise<T> {
  const root = await coreUrl()
  const res = await fetch(root + path, { cache: 'no-store', signal: AbortSignal.timeout(30000) })
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`)
  return res.json() as Promise<T>
}

/** 封面/头像都走内核代理（上游要求带签名 + 解密），前端只拿这个地址 */
export function img(url?: string): string {
  if (!url) return ''
  if (url.startsWith('http')) return `${base ?? ''}/api/img?u=${encodeURIComponent(url)}`
  return url
}

export type ListItem = {
  id?: string
  series_id?: string
  title: string
  cover_url?: string
  description?: string
  episode_count?: number
  rank?: number
  score?: number | string
  heat?: string | number
  labels?: string[]
  categories?: string[]
  online?: boolean
}

export type Paged<T> = {
  items: T[]
  cursor?: string
  has_more?: boolean
}

export const api = {
  /** 刷剧：首页推荐流 */
  discover: (cursor = '') =>
    get<Paged<ListItem>>(`/api/discover?cursor=${encodeURIComponent(cursor)}`),
  /** 排行榜：content 空取默认内容榜 */
  rank: (content = '', board = '', cursor = '', period = '') =>
    get<Paged<ListItem> & { contents?: { id: string; name: string }[]; content?: string }>(
      `/api/rank?content=${encodeURIComponent(content)}&board=${encodeURIComponent(board)}` +
        `&cursor=${encodeURIComponent(cursor)}&period=${encodeURIComponent(period)}`,
    ),
  /** 新剧：按日期推 */
  newest: (cursor = '') =>
    get<Paged<ListItem>>(`/api/new?cursor=${encodeURIComponent(cursor)}`),
}
