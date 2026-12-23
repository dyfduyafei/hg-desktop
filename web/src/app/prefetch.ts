/**
 * 推荐流 / 播放页的相邻内容预热。
 *
 * 只做两类低风险缓存：
 * 1. 分集列表：同一部剧短时间内反复进入时不重复请求；
 * 2. 流式播放路由：请求首字节触发 Go 内核完成播放地址解析、密钥还原和代理注册，
 *    随后立即取消，不下载整集。真正起播时内核直接复用已注册路由。
 */
import { api, vstreamUrl, type Episode } from '../api'
import { loadDefQuality, loadLastEpisode } from './playback'

const EP_CACHE_MAX = 80
const episodeCache = new Map<string, Promise<Episode[]>>()

export function getEpisodesCached(seriesId: string): Promise<Episode[]> {
  if (!seriesId) return Promise.resolve([])
  const hit = episodeCache.get(seriesId)
  if (hit) return hit

  const task = api
    .episodes(seriesId)
    .then((res) => res.items || [])
    .catch((err) => {
      episodeCache.delete(seriesId)
      throw err
    })

  episodeCache.set(seriesId, task)
  if (episodeCache.size > EP_CACHE_MAX) {
    const oldest = episodeCache.keys().next().value
    if (oldest) episodeCache.delete(oldest)
  }
  return task
}

const WARM_TTL = 10 * 60_000
const WARM_MAX = 24
type WarmEntry = { task: Promise<void>; timer: number }
type WarmProbe = { key: string; at: number; ok: boolean; ms: number }
const warmingStreams = new Map<string, WarmEntry>()
let lastProbe: WarmProbe | null = null

/** 首字节探测：让内核注册流式路由 / 刷新已注册路由的 lastUse，随后立即断开，不下载视频字节。 */
async function probeVStream(episodeId: string, quality: string): Promise<void> {
  const started = Date.now()
  const key = `${episodeId}|${quality}`
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 30000)
  try {
    const url = await vstreamUrl(episodeId, quality)
    const res = await fetch(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-0' },
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!res.ok) throw new Error(`warm stream ${res.status}`)
    await res.body?.cancel().catch(() => undefined)
    lastProbe = { key, at: Date.now(), ok: true, ms: Date.now() - started }
  } catch (err) {
    lastProbe = { key, at: Date.now(), ok: false, ms: Date.now() - started }
    throw err
  } finally {
    window.clearTimeout(timer)
  }
}

/** 记录/续期占位；重复 set 时刷新 LRU 顺序并重置计时器。 */
function keepWarm(key: string, task: Promise<void>) {
  const prev = warmingStreams.get(key)
  if (prev) {
    window.clearTimeout(prev.timer)
    warmingStreams.delete(key)
  }
  const timer = window.setTimeout(() => {
    if (warmingStreams.get(key)?.timer === timer) warmingStreams.delete(key)
  }, WARM_TTL)
  warmingStreams.set(key, { task, timer })
  if (warmingStreams.size > WARM_MAX) {
    const oldest = warmingStreams.keys().next().value
    if (oldest) {
      const e = warmingStreams.get(oldest)
      if (e) window.clearTimeout(e.timer)
      warmingStreams.delete(oldest)
    }
  }
}

/**
 * 预热某一集的边播边解密路由；重复调用合并为同一个请求。
 *
 * refresh = true 时即使已有占位也补一次首字节探测：内核 hgstream 的 LRU 按请求
 * 到达时间 lastUse 淘汰已就绪路由，长剧播放到一半时用它给「下一集」续期，
 * 避免真要切集时路由已被挤掉、又得现场重新解析。
 */
export function warmVStream(
  episodeId: string,
  quality = loadDefQuality(),
  refresh = false,
): Promise<void> {
  if (!episodeId) return Promise.resolve()
  const key = `${episodeId}|${quality}`
  const hit = warmingStreams.get(key)
  if (hit && !refresh) return hit.task

  const task = probeVStream(episodeId, quality).catch(() => {
    // 预热失败不影响真正起播；删除占位后允许播放时重新解析。
    const cur = warmingStreams.get(key)
    if (cur && cur.task === task) {
      window.clearTimeout(cur.timer)
      warmingStreams.delete(key)
    }
  })
  keepWarm(key, task)
  return task
}

/** 调试浮层用：预热占位与最近一次探测的只读快照，不触发任何请求。 */
export function warmDebug(): { size: number; keys: string[]; last: WarmProbe | null } {
  return {
    size: warmingStreams.size,
    keys: [...warmingStreams.keys()],
    last: lastProbe ? { ...lastProbe } : null,
  }
}

/** 预热一部剧的续播集（没有观看记录时预热第一集）。 */
export function prefetchSeriesPlay(
  seriesId: string,
  quality = loadDefQuality(),
): Promise<Episode | undefined> {
  if (!seriesId) return Promise.resolve(undefined)
  return getEpisodesCached(seriesId)
    .then((list) => {
      if (!list.length) return undefined
      const lastNumber = loadLastEpisode(seriesId)
      const target =
        (lastNumber > 0 ? list.find((ep) => ep.number === lastNumber) : undefined) || list[0]
      if (target?.id) void warmVStream(target.id, quality)
      return target
    })
    .catch(() => undefined)
}
