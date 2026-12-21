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

const warmingStreams = new Map<string, Promise<void>>()

/** 预热某一集的边播边解密路由；重复调用合并为同一个请求。 */
export function warmVStream(episodeId: string, quality = loadDefQuality()): Promise<void> {
  if (!episodeId) return Promise.resolve()
  const key = `${episodeId}|${quality}`
  const hit = warmingStreams.get(key)
  if (hit) return hit

  const task = (async () => {
    const url = await vstreamUrl(episodeId, quality)
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 30000)
    try {
      // 只要响应头返回，就说明内核路由已经注册；取 1 字节后立刻断开，避免偷跑流量。
      const res = await fetch(url, {
        method: 'GET',
        headers: { Range: 'bytes=0-0' },
        cache: 'no-store',
        signal: controller.signal,
      })
      if (!res.ok) throw new Error(`warm stream ${res.status}`)
      await res.body?.cancel().catch(() => undefined)
    } finally {
      window.clearTimeout(timer)
    }
  })().catch(() => {
    // 预热失败不影响真正起播；删除占位后允许播放时重新解析。
    warmingStreams.delete(key)
  })

  warmingStreams.set(key, task)
  void task.finally(() => {
    // 成功记录保留一小段时间，避免相邻滑动反复发探测请求；内核自身也有路由 LRU。
    window.setTimeout(() => {
      if (warmingStreams.get(key) === task) warmingStreams.delete(key)
    }, 60_000)
  })
  return task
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
