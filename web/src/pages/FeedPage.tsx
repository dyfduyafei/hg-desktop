import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type Artplayer from 'artplayer'
import {
  api,
  img,
  vstreamUrl,
  streamUrl,
  accountApi,
  type ListItem,
  type Episode,
  type DanmakuItem,
  type CommentItem,
  type PlayState,
  type SeriesDetail,
} from '../api'
import { HudBadge } from '../components/HudBadge'
import {
  gradientFromColors,
  pickBadge,
  recStyleBackground,
  recStyleForeground,
} from '../components/pickBadge'
import { ArtStage } from './ArtStage'
import { FEED_GROUPS, findFeedGroup, type FeedGroupKey } from '../app/feedGroups'
import { selectVisibleFeedGroups, useFeedGroupConfig } from '../app/feedGroupConfig'
import { getEpisodesCached, prefetchSeriesPlay, warmVStream } from '../app/prefetch'
import { DanmakuLayer } from './DanmakuLayer'
import { navigate, useRoute } from '../app/router'
import { isLoggedIn, useAccount } from '../app/accountStore'
import {
  loadPosition,
  savePosition,
  loadDuration,
  saveDuration,
  loadLastEpisode,
  saveLastEpisode,
  loadDefQuality,
  fmtClock,
  notifyHistoryChanged,
} from '../app/playback'
import css from './FeedPage.module.css'
import playCss from './PlayPage.module.css'

/* ---------------- 本机互动 id（点赞/追剧暂无官方写接口，与旧客户端一致先落本地） ---------------- */

function fmtHud(n?: number | null): string {
  const v = Number(n) || 0
  if (v >= 100_000_000) return `${(v / 100_000_000).toFixed(1).replace(/\.0$/, '')}亿`
  if (v >= 10_000) return `${(v / 10_000).toFixed(1).replace(/\.0$/, '')}万`
  return String(v)
}

function fmtHeat(v?: string | number | null): string {
  if (typeof v === 'number') return fmtHud(v)
  return v ? String(v) : ''
}

function hexToRgbTriple(hex?: string | null): string {
  let value = hex?.trim().replace(/^#/, '') ?? ''
  if (value.length === 3) value = value.split('').map((ch) => ch + ch).join('')
  if (!/^[0-9a-fA-F]{6}$/.test(value)) return ''
  const n = Number.parseInt(value, 16)
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`
}

const CN_SEASON_DIGITS: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
}

function seasonNumberOf(text?: string | null): number | null {
  const match = /第\s*([0-9]+|[一二三四五六七八九十]+)\s*季/.exec(text ?? '')
  if (!match) return null
  const token = match[1]
  if (/^\d+$/.test(token)) return Number(token)
  if (token === '十') return 10
  if (token.startsWith('十')) return 10 + (CN_SEASON_DIGITS[token[1]] ?? 0)
  if (token.endsWith('十')) return (CN_SEASON_DIGITS[token[0]] ?? 0) * 10
  const parts = token.split('十')
  if (parts.length === 2) {
    return (CN_SEASON_DIGITS[parts[0]] ?? 1) * 10 + (CN_SEASON_DIGITS[parts[1]] ?? 0)
  }
  return CN_SEASON_DIGITS[token] ?? null
}

function titleContainsSeason(title: string, season: number): boolean {
  const matches = title.matchAll(/第\s*(?:[0-9]+|[一二三四五六七八九十]+)\s*季/g)
  for (const match of matches) {
    if (seasonNumberOf(match[0]) === season) return true
  }
  return false
}

const EP_LIKE_KEY = 'hg-desktop.like.episode'
const FAV_KEY = 'hongguo.fav'
const FOLLOW_KEY = 'hongguo.follow'

function readIds(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}
function toggleId(key: string, id: string): boolean {
  const cur = new Set(readIds(key))
  const on = !cur.has(id)
  if (on) cur.add(id)
  else cur.delete(id)
  try {
    localStorage.setItem(key, JSON.stringify([...cur]))
  } catch {
    /* ignore */
  }
  return on
}

const seriesIdOf = (it: ListItem): string => String(it.id || it.series_id || '')

/* ---------------- 列表位置记忆：从播放页返回时恢复片单与滑动位置 ---------------- */

type FeedMemo = {
  items: ListItem[]
  cursor: string
  hasMore: boolean
  pos: number
}

/* 推荐流分组的取数定义在 app/feedGroups，排序/启停配置在 app/feedGroupConfig。
 * 这里只额外记住“上次停在哪个分组”，分组被隐藏时由组件校正到第一个可见组。 */
const FEED_GROUP_KEY = 'hg-desktop.feedGroup'

function loadFeedGroup(): FeedGroupKey {
  try {
    return findFeedGroup(localStorage.getItem(FEED_GROUP_KEY)).key
  } catch {
    return 'recommend'
  }
}

const feedMemos: Partial<Record<FeedGroupKey, FeedMemo>> = {}

/* ============================== 单部剧播放卡 ============================== */

function FeedCard({
  item,
  active,
  onSwitchSeries,
}: {
  item: ListItem
  active: boolean
  onSwitchSeries: (d: number) => void
}) {
  const sid = seriesIdOf(item)
  const openLogin = useAccount((s) => s.openLogin)
  const loggedIn = useAccount(isLoggedIn)

  const [eps, setEps] = useState<Episode[]>([])
  const [idx, setIdx] = useState(0)
  const [meta, setMeta] = useState<SeriesDetail | null>(null)
  const [src, setSrc] = useState('')
  const [phase, setPhase] = useState<'preparing' | 'ready' | 'error'>('preparing')
  const [errMsg, setErrMsg] = useState('')
  const [duration, setDuration] = useState(0)
  const [ended, setEnded] = useState(false)
  const [buffering, setBuffering] = useState(true)
  const [dims, setDims] = useState({ w: 0, h: 0 })
  const [playing, setPlaying] = useState(false)
  const [dm, setDm] = useState<DanmakuItem[]>([])
  const [liked, setLiked] = useState(false)
  const [fav, setFav] = useState(() => readIds(FAV_KEY).includes(sid))
  const [follow, setFollow] = useState(() => readIds(FOLLOW_KEY).includes(sid))
  const [artReady, setArtReady] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [comments, setComments] = useState<CommentItem[]>([])
  const [commentCount, setCommentCount] = useState<number | null>(null)
  const [cmtLoading, setCmtLoading] = useState(false)
  const [cmtText, setCmtText] = useState('')
  const [cmtSending, setCmtSending] = useState(false)
  const [hudVisible, setHudVisible] = useState(true)

  const artRef = useRef<Artplayer | null>(null)
  const activeRef = useRef(active)
  activeRef.current = active
  const currentRef = useRef(0)
  const seekRef = useRef(0)
  const saveAtRef = useRef(0)
  const seqRef = useRef(0)
  const legacyEpRef = useRef<string>('')
  const hideTimer = useRef<number | undefined>(undefined)
  const durationRef = useRef(0)
  const dragTimeRef = useRef<number | null>(null)
  const progressFillRef = useRef<HTMLDivElement | null>(null)
  const progressKnobRef = useRef<HTMLDivElement | null>(null)
  const timeCodeRef = useRef<HTMLSpanElement | null>(null)

  const ep = eps[idx]
  const likeCount = (Number(ep?.digg_count) || 0) + (liked ? 1 : 0)
  const quality = useMemo(() => loadDefQuality(), [])

  /* 高频进度直接写 DOM，不经过 React state，避免播放时整卡反复 render。 */
  const paintProgress = useCallback((time: number, dur: number) => {
    const safeTime = Number.isFinite(time) && time > 0 ? time : 0
    const safeDur = Number.isFinite(dur) && dur > 0 ? dur : 0
    const percent = safeDur > 0 ? Math.min(1, Math.max(0, safeTime / safeDur)) : 0
    const percentText = `${percent * 100}%`

    if (progressFillRef.current) {
      progressFillRef.current.style.width = percentText
    }
    if (progressKnobRef.current) {
      progressKnobRef.current.style.left = `clamp(6px, ${percentText}, calc(100% - 6px))`
    }
    if (timeCodeRef.current) {
      timeCodeRef.current.textContent = fmtClock(safeTime)
    }
  }, [])

  useEffect(() => {
    durationRef.current = duration
    paintProgress(currentRef.current, duration)
  }, [duration, paintProgress])

  useEffect(() => {
    if (!artReady) return
    let raf = 0
    const tick = () => {
      // 拖拽过程中由 pointer 事件直接绘制预览，避免 rAF 用旧播放时间覆盖滑块。
      if (dragTimeRef.current === null) {
        const video = artRef.current?.video
        if (video) {
          const t = Number.isFinite(video.currentTime) ? video.currentTime : 0
          currentRef.current = t
          paintProgress(t, durationRef.current)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [artReady, paintProgress])

  /* 控件静止自动隐藏；暂停 / 评论面板打开时常显 */
  const pokeHud = useCallback(() => {
    setHudVisible(true)
    window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => {
      if (artRef.current && !artRef.current.video.paused && !panelOpen) setHudVisible(false)
    }, 3000)
  }, [panelOpen])

  useEffect(() => {
    pokeHud()
    return () => window.clearTimeout(hideTimer.current)
  }, [pokeHud, playing, panelOpen])

  /* 点赞和评论都是分集维度；评论数直接用分集列表字段，打开评论抽屉时再校准总数。 */
  useEffect(() => {
    const epId = ep?.id
    setLiked(Boolean(epId) && readIds(EP_LIKE_KEY).includes(epId))
    setComments([])
    setCommentCount(typeof ep?.comment_count === 'number' ? ep.comment_count : null)
    setCmtText('')
    setCmtLoading(false)
  }, [sid, ep?.id, ep?.comment_count])

  /* 解析分集，并定位到上次看到的集 */
  useEffect(() => {
    let alive = true
    setEps([])
    setIdx(0)
    setMeta(null)
    if (!sid) return
    void api
      .series(sid)
      .then((detail) => {
        if (alive) setMeta(detail)
      })
      .catch(() => undefined)
    void getEpisodesCached(sid)
      .then((list) => {
        if (!alive) return
        let target = 0
        const lastN = loadLastEpisode(sid)
        if (lastN > 0) {
          const i = list.findIndex((e) => e.number === lastN)
          if (i >= 0) target = i
        }
        setEps(list)
        setIdx(target)
      })
      .catch(() => {
        if (alive) setErrMsg('分集加载失败')
      })
    return () => {
      alive = false
    }
  }, [sid])

  const flushProgress = useCallback(
    (epId?: string, epNumber?: number) => {
      const id = epId || ep?.id
      if (!id) return
      const t = currentRef.current
      if (t > 3) {
        savePosition(id, t)
        if (duration > 0) saveDuration(id, duration)
        if (epNumber) saveLastEpisode(sid, epNumber)
        notifyHistoryChanged()
        if (loggedIn) {
          void accountApi
            .syncHistory({
              series_id: sid,
              episode_id: id,
              title: item.title,
              cover: item.cover_url,
              position_ms: Math.round(t * 1000),
              duration_ms: Math.round((duration || 0) * 1000),
              episode_index: epNumber,
            })
            .catch(() => undefined)
        }
      }
    },
    [duration, ep, sid, item.title, item.cover_url, loggedIn],
  )

  /* 取流：默认流式代理；失败回退 prepare + 轮询 + /stream */
  useEffect(() => {
    if (!ep) return
    const epId = ep.id
    const seq = ++seqRef.current
    seekRef.current = loadPosition(epId)
    currentRef.current = 0
    dragTimeRef.current = null
    // 注意：不要 setSrc('')，否则会卸载 ArtStage，切集无法走 switchUrl 复用实例。
    // 新地址就绪前由 phase 遮罩盖住旧画面，并先暂停旧流避免继续出声。
    setBuffering(true)
    setEnded(false)
    try {
      artRef.current?.pause?.()
    } catch {
      /* ignore */
    }
    const savedDuration = loadDuration(epId)
    durationRef.current = savedDuration
    setDuration(savedDuration)
    paintProgress(0, savedDuration)
    setErrMsg('')
    setPhase('preparing')

    let timer: number | undefined
    let tries = 0
    let netFails = 0
    const started = Date.now()

    const applyReady = async (url: string) => {
      if (seq !== seqRef.current) return
      setSrc(url)
      setPhase('ready')
      saveLastEpisode(sid, ep.number)
    }

    if (legacyEpRef.current !== epId) {
      vstreamUrl(epId, quality)
        .then((url) => {
          if (seq === seqRef.current) void applyReady(url)
        })
        .catch(() => {
          legacyEpRef.current = epId
          void pollLegacy()
        })
    } else {
      void pollLegacy()
    }

    async function pollLegacy() {
      const tick = async () => {
        if (seq !== seqRef.current) return
        try {
          const st: PlayState = await api.playStatus(epId, quality)
          if (seq !== seqRef.current) return
          if (st.duration && st.duration > 0) setDuration(st.duration / 1000)
          if (st.status === 'ready' && st.url) {
            const url = await streamUrl(epId, quality, st.size)
            if (seq === seqRef.current) await applyReady(url)
            return
          }
          if (st.status === 'failed') {
            if (tries < 5) {
              tries += 1
              void api.preparePlay(epId, quality).catch(() => undefined)
              timer = window.setTimeout(tick, 900 * tries)
              return
            }
            if (seq === seqRef.current) {
              setPhase('error')
              setErrMsg(st.error || '这一集暂时解析不出来')
            }
            return
          }
          if (Date.now() - started > 40000) {
            if (seq === seqRef.current) {
              setPhase('error')
              setErrMsg('准备超时，检查网络后重试')
            }
            return
          }
          timer = window.setTimeout(tick, 700)
        } catch {
          if (seq !== seqRef.current) return
          netFails += 1
          if (netFails > 5) {
            setPhase('error')
            setErrMsg('连不上本地内核')
            return
          }
          timer = window.setTimeout(tick, Math.min(700 * netFails, 4000))
        }
      }
      void api.preparePlay(epId, quality).catch(() => undefined)
      timer = window.setTimeout(tick, 400)
    }

    /* 预热同剧下一集的流式路由，不触发整集下载 */
    const nextEp = eps[idx + 1]
    if (nextEp) void warmVStream(nextEp.id, quality)

    return () => {
      window.clearTimeout(timer)
      flushProgress(epId, ep.number)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ep?.id, quality])

  /* 弹幕 */
  useEffect(() => {
    if (!sid || !ep?.id) {
      setDm([])
      return
    }
    let alive = true
    api
      .danmaku(sid, ep.id, duration || 300)
      .then((r) => {
        if (!alive) return
        const seen = new Set<string>()
        const list: DanmakuItem[] = []
        for (const d of r.items || []) {
          if (!d.text || seen.has(d.id)) continue
          seen.add(d.id)
          list.push(d)
        }
        setDm(list)
      })
      .catch(() => alive && setDm([]))
    return () => {
      alive = false
    }
  }, [sid, ep?.id, duration > 0])

  /* 离开可视卡：暂停并落进度；回到当前卡或播放器就绪后自动起播 */
  useEffect(() => {
    const art = artRef.current
    if (!art || !artReady) return
    if (active) {
      void art.play?.().catch(() => undefined)
    } else {
      art.pause?.()
      flushProgress()
    }
  }, [active, artReady, flushProgress])

  const togglePlay = useCallback(() => {
    const art = artRef.current
    if (!art) return
    if (art.video.paused) void art.play().catch(() => undefined)
    else art.pause()
  }, [])

  const onEnded = useCallback(() => {
    if (!activeRef.current) return
    flushProgress()

    // 推荐流内部不自动 setIdx 连播；当前预览集播完后进入完整播放页，
    // 有下一集时按红果口径从下一集开始，最后一集则进入播放页当前集。
    const targetNumber = idx + 1 < eps.length ? eps[idx + 1].number : ep?.number
    if (sid && targetNumber) {
      saveLastEpisode(sid, targetNumber)
      navigate(`/play/${sid}/${targetNumber}`)
      return
    }

    setEnded(true)
  }, [idx, eps, ep?.number, sid, navigate, flushProgress])

  const replayCurrent = useCallback(() => {
    const art = artRef.current
    if (!art) return
    art.currentTime = 0
    currentRef.current = 0
    dragTimeRef.current = null
    setEnded(false)
    paintProgress(0, durationRef.current)
    void art.play?.().catch(() => undefined)
  }, [paintProgress])

  const seekTo = useCallback(
    (time: number) => {
      const art = artRef.current
      if (!art) return
      art.currentTime = time
      currentRef.current = time
      setEnded(false)
      paintProgress(time, durationRef.current)
    },
    [paintProgress],
  )

  const ratioFromClientX = useCallback((track: HTMLElement, clientX: number) => {
    const rect = track.getBoundingClientRect()
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  }, [])

  const onScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const dur = durationRef.current
    if (!dur || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()

    const track = e.currentTarget
    try {
      track.setPointerCapture(e.pointerId)
    } catch {
      /* 旧 WebView 不支持 pointer capture 时忽略 */
    }

    const time = ratioFromClientX(track, e.clientX) * dur
    dragTimeRef.current = time
    paintProgress(time, dur)
  }

  const onScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const dur = durationRef.current
    if (dragTimeRef.current === null || !dur) return
    const time = ratioFromClientX(e.currentTarget, e.clientX) * dur
    dragTimeRef.current = time
    paintProgress(time, dur)
  }

  const finishScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const dur = durationRef.current
    if (dragTimeRef.current === null || !dur) return
    const time = ratioFromClientX(e.currentTarget, e.clientX) * dur
    dragTimeRef.current = null
    seekTo(time)
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
    window.setTimeout(() => flushProgress(), 0)
  }

  const cmtListRef = useRef<HTMLDivElement | null>(null)
  const commentReqRef = useRef(0)
  const panelOpenRef = useRef(panelOpen)
  panelOpenRef.current = panelOpen

  const openComments = useCallback(async () => {
    if (!ep) return
    const reqId = ++commentReqRef.current
    setPanelOpen(true)
    setCmtLoading(true)
    try {
      const page = await api.episodeComments(sid, ep.id, '', 30)
      if (reqId !== commentReqRef.current) return
      setComments(page.items || [])
      if (typeof page.total === 'number') setCommentCount(page.total)
    } catch {
      if (reqId === commentReqRef.current) setComments([])
    } finally {
      if (reqId === commentReqRef.current) setCmtLoading(false)
    }
  }, [sid, ep])

  // 评论抽屉保持打开时切集，自动加载新集评论；旧集慢响应不能覆盖新集。
  useEffect(() => {
    if (panelOpenRef.current) void openComments()
  }, [openComments])

  const sendComment = useCallback(async () => {
    const text = cmtText.trim()
    if (!text || !ep || cmtSending) return
    if (!loggedIn) {
      openLogin()
      return
    }
    setCmtSending(true)
    try {
      await api.sendComment({ series_id: sid, episode_id: ep.id, text })
      setComments((prev) => [
        { id: `local-${Date.now()}`, text, user: '我', local: true },
        ...prev,
      ])
      setCommentCount((n) => (typeof n === 'number' ? n + 1 : n))
      setCmtText('')
      window.setTimeout(() => {
        if (cmtListRef.current) cmtListRef.current.scrollTop = 0
      }, 60)
    } finally {
      setCmtSending(false)
    }
  }, [cmtText, ep, cmtSending, loggedIn, openLogin, sid])

  const onLike = () => {
    if (!loggedIn) return openLogin()
    if (!ep?.id) return
    setLiked(toggleId(EP_LIKE_KEY, ep.id))
  }
  const onFav = async () => {
    if (!loggedIn) return openLogin()
    const next = !fav
    setFav(next)
    try {
      await accountApi.collectSet(sid, next, {
        title: item.title,
        cover: item.cover_url,
        episode_cnt: item.episode_count,
      })
      const ids = new Set(readIds(FAV_KEY))
      if (next) ids.add(sid)
      else ids.delete(sid)
      localStorage.setItem(FAV_KEY, JSON.stringify([...ids]))
    } catch {
      setFav(!next)
    }
  }
  const onFollow = () => {
    if (!loggedIn) return openLogin()
    setFollow(toggleId(FOLLOW_KEY, sid))
  }

  const isLastEp = idx >= eps.length - 1
  // 片单 episode_count 常见 1000 之类占位脏值，集数一律以分集接口实际返回为准
  const totalCount = eps.length
  const numericHeatText = fmtHeat(meta?.heat ?? item.heat)
  const serverHeatText = item.heat_text?.trim() || ''
  const followHeatText =
    !serverHeatText && item.follow_count ? `${fmtHud(item.follow_count)}人在追` : ''
  const heatText = serverHeatText || followHeatText || numericHeatText
  const heatLabel =
    serverHeatText || followHeatText
      ? heatText
      : heatText
        ? `热播 · ${heatText}`
        : ''
  const heatReason = item.heat_reason?.trim() || ''
  const heatIcon = item.heat_icon?.trim() || ''
  const heatGradient =
    gradientFromColors(item.heat_colors, item.heat_style?.orientation) ??
    recStyleBackground(item.heat_style)
  const heatTextColor = recStyleForeground(item.heat_style)
  const heatStyle =
    heatGradient || heatTextColor
      ? ({
          ...(heatGradient ? { background: heatGradient } : {}),
          ...(heatTextColor ? { color: heatTextColor } : {}),
        } as CSSProperties)
      : undefined
  const themeRgb = hexToRgbTriple(item.theme_color)
  const hudStyle = themeRgb ? ({ '--feed-theme-rgb': themeRgb } as CSSProperties) : undefined
  const hudBadge = pickBadge({ ...item, ...meta }, { hotAt: 20_000_000 })
  const normalLabels = (item.labels ?? []).filter((label) => !/首发|爆剧|新剧/.test(label))
  const seasonRowText = item.rows?.find(
    (row) => row.kind === 43 || /第\s*(?:[0-9]+|[一二三四五六七八九十]+)\s*季/.test(row.text ?? ''),
  )?.text
  const seasonNumber = seasonNumberOf(seasonRowText)
  const seasonLabel = seasonNumber ? `第 ${seasonNumber} 季` : ''
  const seasonInTitle = seasonNumber ? titleContainsSeason(item.title, seasonNumber) : false
  const episodeLabel = `${
    seasonLabel && !seasonInTitle ? `${seasonLabel} · ` : ''
  }第 ${ep?.number ?? idx + 1} 集`

  // HUD 元信息只保留“当前集 + 一个题材/内容标签”。
  // 总集数已在“观看完整短剧”按钮展示；首发/爆剧/热度/预约等已有独立胶囊，不再重复塞标签。
  const hudMarketingRe =
    /(首发|爆|新剧|热度|热播|预约|预告|榜单|收藏|点赞|评论|在追|\d+(?:\.\d+)?\s*万)/
  const genreSource = normalLabels.length
    ? normalLabels
    : item.categories || meta?.cats || []
  const genreText = Array.from(
    new Set(
      genreSource
        .map((label) => label?.trim())
        .filter((label): label is string => Boolean(label)),
    ),
  )
    .filter((label) => label !== hudBadge?.text && !hudMarketingRe.test(label))
    .slice(0, 2)
    .join(' · ')
  const hudTags = [episodeLabel, genreText].filter(Boolean)
  const castLabelRaw = item.cast_label || meta?.cast_label || '演员'
  const feedCastLabel = castLabelRaw === '角色' ? '角色' : '演员'
  const feedCelebrities = (item.celebrities ?? []).filter((person) => person.name || person.role_name)
  const feedCast = (item.cast?.length ? item.cast : (meta?.cast ?? []))
    .map((name) => name.trim())
    .filter(Boolean)
    .slice(0, 3)
  const castNames = feedCast.length
    ? feedCast
    : feedCelebrities
        .map((person) =>
          (feedCastLabel === '角色' ? person.role_name || person.name : person.name || person.role_name)?.trim(),
        )
        .filter((name): name is string => Boolean(name))
        .slice(0, 3)
  return (
    <div className={css.card} onMouseMove={pokeHud}>
      {/* 封面兜底背景 */}
      {item.cover_url ? (
        <img className={css.poster} src={img(item.cover_url)} alt="" draggable={false} />
      ) : (
        <div className={css.posterBlank} />
      )}

      {src && (
        <div className={css.stage}>
          <ArtStage
            url={src}
            rate={1.25}
            onReady={(art) => {
              artRef.current = art
              setArtReady(true)
              if (activeRef.current) void art.play?.().catch(() => undefined)
              if (seekRef.current > 0) {
                try {
                  art.currentTime = seekRef.current
                } catch {
                  /* ignore */
                }
                seekRef.current = 0
              }
            }}
            onMeta={(art) => {
              setDims({ w: art.video.videoWidth || 0, h: art.video.videoHeight || 0 })
              if (art.duration > 0) setDuration(art.duration)
              if (seekRef.current > 0) {
                try {
                  art.currentTime = seekRef.current
                } catch {
                  /* ignore */
                }
                seekRef.current = 0
              }
            }}
            onDuration={(art) => {
              if (Number.isFinite(art.duration) && art.duration > 0) setDuration(art.duration)
            }}
            onTime={(art) => {
              const t = art.currentTime
              currentRef.current = t
              const now = Date.now()
              if (now - saveAtRef.current > 3000 && ep) {
                saveAtRef.current = now
                savePosition(ep.id, t)
              }
            }}
            onPlay={() => {
              setPlaying(true)
              setBuffering(false)
              setEnded(false)
            }}
            onPause={() => setPlaying(false)}
            onLoadingChange={setBuffering}
            onEnded={onEnded}
            onError={() => {
              setBuffering(false)
              if (ep) {
                legacyEpRef.current = ''
                setPhase('error')
                setErrMsg('播放失败，正在尝试备用链路')
                // 触发 effect 重走旧链路：改 legacy 标记后用换集 effect 不便，直接刷新 src 解析
                const epId = ep.id
                let tries = 0
                const tick = async () => {
                  try {
                    await api.preparePlay(epId, quality)
                    const st = await api.playStatus(epId, quality)
                    if (st.status === 'ready') {
                      setSrc(await streamUrl(epId, quality, st.size))
                      setPhase('ready')
                    } else if (st.status === 'failed' && tries < 5) {
                      tries += 1
                      window.setTimeout(tick, 900 * tries)
                    }
                  } catch {
                    /* ignore */
                  }
                }
                void tick()
              }
            }}
            onSurfaceClick={togglePlay}
          />
          {dm.length > 0 && (
            <DanmakuLayer
              items={dm}
              getTime={() => artRef.current?.currentTime ?? currentRef.current}
              videoW={dims.w}
              videoH={dims.h}
            />
          )}
        </div>
      )}

      {/* 加载 / 错误遮罩 */}
      {phase !== 'ready' && (
        <div className={css.loading}>
          {phase === 'error' ? (
            <>
              <p>{errMsg || '播放失败'}</p>
              <button type="button" onClick={() => onSwitchSeries(1)}>
                上滑看下一部
              </button>
            </>
          ) : (
            <>
              <span className={css.spinner} />
              <p>正在加载播放源…</p>
            </>
          )}
        </div>
      )}

      {/* 中央播放键：与播放页 bigPlay 完全一致；缓冲/切集时不显示 */}
      {phase === 'ready' && !playing && !buffering && (
        <button
          type="button"
          className={playCss.bigPlay}
          onClick={ended ? replayCurrent : togglePlay}
          aria-label={ended ? '重新播放' : '播放'}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M7 4.6 19.6 12 7 19.4Z"
              fill="currentColor"
              stroke="currentColor"
              strokeWidth="3.8"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      )}

      {/* 底部 HUD：结构、间距和控件尺寸与播放页保持一致 */}
      <div
        className={`${playCss.bottom} ${css.feedHud} ${hudVisible ? '' : css.hudHidden}`}
        style={hudStyle}
      >
        <div className={`${playCss.bottomScrim} ${css.feedScrim}`} />
        <div className={playCss.info}>
          <div className={playCss.hudLeft}>
            {heatLabel ? (
              <button
                type="button"
                className={playCss.hudHeat}
                style={heatStyle}
                data-server-colors={heatGradient ? 'true' : undefined}
                title={heatReason || undefined}
                onClick={() => sid && navigate(`/series/${sid}`)}
              >
                {heatIcon ? (
                  <img className={playCss.hudHeatIc} src={heatIcon} alt="" aria-hidden="true" />
                ) : (
                  <svg className={playCss.hudHeatIc} viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M7 4h10v2h3v3a4 4 0 0 1-4 4h-.4A5 5 0 0 1 13 15.9V18h3v2H8v-2h3v-2.1A5 5 0 0 1 8.4 13H8a4 4 0 0 1-4-4V6h3V4Zm0 4H6v1a2 2 0 0 0 1 1.7V8Zm10 0v2.7A2 2 0 0 0 18 9V8h-1Z" fill="currentColor" />
                  </svg>
                )}
                <span>{heatLabel}</span>
                {heatReason ? <span className={css.heatReason}>{heatReason}</span> : null}
                <svg className={playCss.hudHeatArrow} viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m9 5.5 6.5 6.5L9 18.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            ) : null}

            <div className={playCss.hudTitleRow}>
              <HudBadge badge={hudBadge} className={playCss.hudBadge} />
              <button
                type="button"
                className={playCss.hudTitle}
                onClick={() => sid && navigate(`/series/${sid}`)}
              >
                {item.title}
              </button>
            </div>

            {(hudTags.length > 0 || castNames.length > 0) && (
              <div className={playCss.hudMeta}>
                {hudTags.map((tag) => (
                  <span key={tag} className={playCss.hudTag}>{tag}</span>
                ))}
                {castNames.length > 0 && (
                  <span className={`${playCss.hudTag} ${css.castInline}`}>
                    <span className={css.castLabel}>{feedCastLabel}</span>
                    <span className={css.castNames}>{castNames.join(' ')}</span>
                  </span>
                )}
              </div>
            )}

            {item.description ? (
              <div className={playCss.hudHot}>
                <span className={playCss.hudHotTag}>简介</span>
                <span className={playCss.hudHotText}>{item.description}</span>
              </div>
            ) : null}

            {isLastEp && ended && !playing ? (
              <button type="button" className={css.nextDrama} onClick={() => onSwitchSeries(1)}>
                上滑看下一部 ↑
              </button>
            ) : null}
          </div>

          <div
            className={`${playCss.hudSide} ${hudVisible && !panelOpen ? '' : css.hudHidden}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className={`${playCss.hudBtn} ${fav ? playCss.hudOn : ''}`}
              onClick={onFav}
              aria-label="收藏"
              aria-pressed={fav}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 3.9c.3 0 .5.2.7.5l2.2 4.6 5 .8c.7.1 1 .9.5 1.4l-3.6 3.6.9 5c.1.7-.6 1.2-1.2.9L12 18.3l-4.5 2.4c-.6.3-1.3-.2-1.2-.9l.9-5-3.6-3.6c-.5-.5-.2-1.3.5-1.4l5-.8 2.2-4.6c.2-.3.4-.5.7-.5z" />
              </svg>
              <em>{item.follow_count ? fmtHud(item.follow_count) : '收藏'}</em>
            </button>

            <button
              type="button"
              className={`${playCss.hudBtn} ${panelOpen ? playCss.hudOn : ''}`}
              onClick={openComments}
              aria-label="评论"
              aria-pressed={panelOpen}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M12 4.4a7.9 7.9 0 0 1 0 15.8 8.3 8.3 0 0 1-2.6-.4l-3.6.9a.7.7 0 0 1-.9-.9l.9-3.4A7.9 7.9 0 0 1 12 4.4zm-3.65 7.35a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3zm3.65 0a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3zm3.65 0a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3z"
                />
              </svg>
              <em>
                {(commentCount ?? comments.length) > 0
                  ? fmtHud(commentCount ?? comments.length)
                  : '评论'}
              </em>
            </button>

            <button
              type="button"
              className={`${playCss.hudBtn} ${liked ? playCss.hudOn : ''}`}
              onClick={onLike}
              aria-label="点赞"
              aria-pressed={liked}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 20.8c-.4 0-.8-.1-1.1-.4C6.3 16.7 3.2 13.7 3.2 10.2A5.3 5.3 0 0 1 12 6.3a5.3 5.3 0 0 1 8.8 3.9c0 3.5-3.1 6.5-7.7 10.2-.3.3-.7.4-1.1.4z" />
              </svg>
              <em>{likeCount > 0 ? fmtHud(likeCount) : liked ? '已赞' : '点赞'}</em>
            </button>

            <button
              type="button"
              className={`${playCss.hudBtn} ${follow ? playCss.hudOn : ''}`}
              onClick={onFollow}
              aria-label="追剧"
              aria-pressed={follow}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 3.8c.4 0 .7.3.7.7v.6a5.4 5.4 0 0 1 4.7 5.4v3.6l1.5 3c.3.6-.2 1.4-.9 1.4H5c-.7 0-1.2-.8-.9-1.4l1.5-3v-3.6a5.4 5.4 0 0 1 4.7-5.4v-.6c0-.4.3-.7.7-.7z" />
              </svg>
              <em>{follow ? '已追' : '追剧'}</em>
            </button>
          </div>
        </div>

        <div className={playCss.controls}>
          <div className={playCss.scrubFull}>
            <div
              className={playCss.track}
              onPointerDown={onScrubPointerDown}
              onPointerMove={onScrubPointerMove}
              onPointerUp={finishScrub}
              onPointerCancel={() => {
                dragTimeRef.current = null
              }}
            >
              <div ref={progressFillRef} className={playCss.trackFill} />
              <div ref={progressKnobRef} className={playCss.trackKnob} />
            </div>
          </div>

          <div className={playCss.btnRow}>
            <div className={playCss.btnLeft}>
              <button
                type="button"
                className={playCss.playBtn}
                onClick={togglePlay}
                aria-label={playing ? '暂停' : '播放'}
              >
                {playing ? (
                  <svg viewBox="0 0 24 24" width="22" height="22">
                    <path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" width="22" height="22">
                    <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
                  </svg>
                )}
              </button>

              <span className={playCss.timeCode}>
                <span ref={timeCodeRef}>{fmtClock(0)}</span><i>/</i>{fmtClock(duration)}
              </span>
            </div>

            <button
              type="button"
              className={css.watchFullCta}
              onClick={() => sid && navigate(`/play/${sid}/${ep?.number ?? 1}`)}
            >
              <span className={css.watchFullIcon}>
                <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                  <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
                </svg>
              </span>
              <span className={css.watchFullText}>
                观看完整短剧{totalCount > 0 ? ` · 全 ${totalCount} 集` : ''}
              </span>
              <svg className={css.watchFullArrow} viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                <path d="M9 5.5 15.5 12 9 18.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* 评论抽屉 */}
      {panelOpen && (
        <div className={css.commentPanel} data-feed-panel>
          <header>
            <span>评论</span>
            <button type="button" onClick={() => setPanelOpen(false)} aria-label="关闭评论">×</button>
          </header>
          <div className={css.commentList} ref={cmtListRef}>
            {cmtLoading ? (
              <p className={css.cmtHint}>加载中…</p>
            ) : comments.length === 0 ? (
              <p className={css.cmtHint}>还没有评论，来抢沙发</p>
            ) : (
              comments.map((c) => (
                <div key={c.id} className={css.commentItem}>
                  <b>{c.user || '网友'}</b>
                  <p>{c.text}</p>
                </div>
              ))
            )}
          </div>
          <div className={css.commentInput}>
            <input
              value={cmtText}
              onChange={(e) => setCmtText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void sendComment()}
              placeholder={loggedIn ? '说点什么…' : '登录后评论'}
            />
            <button type="button" onClick={() => void sendComment()}>发送</button>
          </div>
        </div>
      )}
    </div>
  )
}

/* ============================== 竖滑容器 ============================== */

export function FeedPage() {
  const route = useRoute()
  const active = route.group === 'discover'

  const [group, setGroup] = useState<FeedGroupKey>(loadFeedGroup)
  const [items, setItems] = useState<ListItem[]>(() => feedMemos[group]?.items || [])
  const [cursor, setCursor] = useState(() => feedMemos[group]?.cursor || '')
  const [hasMore, setHasMore] = useState(() => feedMemos[group]?.hasMore ?? true)
  const [pos, setPos] = useState(() => feedMemos[group]?.pos || 0)
  const [dir, setDir] = useState<1 | -1>(1)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')

  const lockRef = useRef(0)
  const touchY = useRef<number | null>(null)
  const listLen = items.length

  const groupOrder = useFeedGroupConfig((s) => s.order)
  const groupHidden = useFeedGroupConfig((s) => s.hidden)
  const visibleGroups = useMemo(
    () => selectVisibleFeedGroups(groupOrder, groupHidden),
    [groupOrder, groupHidden],
  )
  const groupConf = findFeedGroup(group)
  const groupRef = useRef(group)
  groupRef.current = group
  /* 请求代际：切换分组后，旧分组在途响应一律丢弃，避免写脏新片单 */
  const reqSeq = useRef(0)

  /* 记忆当前分组位置 */
  useEffect(() => {
    feedMemos[group] = { items, cursor, hasMore, pos }
  }, [group, items, cursor, hasMore, pos])

  const loadMore = useCallback(async () => {
    if (loading || !hasMore) return
    const gk = groupRef.current
    const conf = FEED_GROUPS.find((x) => x.key === gk) ?? FEED_GROUPS[0]
    const seq = ++reqSeq.current
    setLoading(true)
    try {
      const page =
        conf.kind === 'filter'
          ? await api.theaterFilter({ genre: [conf.genre || ''] }, cursor)
          : await api.discover(cursor, conf.channel || '')
      if (seq !== reqSeq.current || groupRef.current !== gk) return
      setItems((prev) => {
        const seen = new Set(prev.map(seriesIdOf))
        return [...prev, ...(page.items || []).filter((x) => !seen.has(seriesIdOf(x)))]
      })
      setCursor(page.cursor || '')
      setHasMore(Boolean(page.has_more))
      setErr('')
    } catch (e) {
      if (seq === reqSeq.current) setErr(String(e))
    } finally {
      if (seq === reqSeq.current) setLoading(false)
    }
  }, [cursor, hasMore, loading])

  /* 切换分组：存旧组进度、恢复新组缓存；新组为空时由 [group] effect 拉取 */
  const switchGroup = useCallback(
    (next: FeedGroupKey) => {
      if (next === groupRef.current) return
      feedMemos[groupRef.current] = { items, cursor, hasMore, pos }
      reqSeq.current += 1
      groupRef.current = next
      setGroup(next)
      try {
        localStorage.setItem(FEED_GROUP_KEY, next)
      } catch {
        /* ignore */
      }
      const m = feedMemos[next]
      setItems(m?.items || [])
      setCursor(m?.cursor || '')
      setHasMore(m?.hasMore ?? true)
      setPos(m?.pos || 0)
      setDir(1)
      setErr('')
      setLoading(false)
    },
    [items, cursor, hasMore, pos],
  )

  /* 当前分组被配置隐藏（或配置异常为空）时，回退到第一个可见分组 */
  useEffect(() => {
    if (!visibleGroups.some((g) => g.key === group)) {
      const first = visibleGroups[0]
      if (first) switchGroup(first.key)
    }
  }, [visibleGroups, group, switchGroup])

  /* 首次进入 / 切到尚未加载的分组 */
  useEffect(() => {
    if (items.length === 0 && !loading && hasMore) void loadMore()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group])

  const go = useCallback(
    (d: number) => {
      const now = Date.now()
      if (now - lockRef.current < 430) return
      setPos((p) => {
        const t = p + d
        if (t < 0 || t >= listLen) return p
        lockRef.current = now
        setDir(d > 0 ? 1 : -1)
        return t
      })
    },
    [listLen],
  )
  const goRef = useRef(go)
  goRef.current = go

  /* 快到尾部补页 */
  useEffect(() => {
    if (listLen > 0 && pos >= listLen - 3 && hasMore && !loading) void loadMore()
  }, [pos, listLen, hasMore, loading, loadMore])

  /* 相邻剧预热：下一部优先，上一部延后；快速连滑时只预热停留后的目标 */
  useEffect(() => {
    const next = items[pos + 1]
    const prev = items[pos - 1]
    const nextSid = next ? seriesIdOf(next) : ''
    const prevSid = prev ? seriesIdOf(prev) : ''

    const timers: number[] = []
    if (nextSid) {
      if (next?.cover_url) {
        const cover = new Image()
        cover.src = img(next.cover_url)
      }
      timers.push(window.setTimeout(() => void prefetchSeriesPlay(nextSid), 260))
    }
    if (prevSid) {
      if (prev?.cover_url) {
        const cover = new Image()
        cover.src = img(prev.cover_url)
      }
      timers.push(window.setTimeout(() => void prefetchSeriesPlay(prevSid), 1200))
    }
    return () => timers.forEach((t) => window.clearTimeout(t))
  }, [items, pos])

  /* 滚轮 + 键盘 */
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return
      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault()
        goRef.current(1)
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault()
        goRef.current(-1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])

  const onWheel = (e: React.WheelEvent) => {
    if ((e.target as HTMLElement).closest('[data-feed-panel]')) return
    if (Math.abs(e.deltaY) < 12) return
    go(e.deltaY > 0 ? 1 : -1)
  }

  const current = items[pos]
  const bgCover = current?.cover_url

  return (
    <div className={css.root} onWheel={onWheel}>
      {bgCover ? (
        <img className={css.bg} src={img(bgCover)} alt="" draggable={false} />
      ) : (
        <div className={css.bgBlank} />
      )}
      <div className={css.bgMask} />

      <div className={css.stageWrap}>
        {items.length === 0 ? (
          <div className={css.empty}>
            {err ? (
              <>
                <p>{groupConf.label}加载失败</p>
                <button type="button" onClick={() => void loadMore()}>重试</button>
              </>
            ) : (
              <span className={css.spinner} />
            )}
          </div>
        ) : (
          current && (
            <div
              key={`${seriesIdOf(current)}-${dir}`}
              className={`${css.slide} ${dir > 0 ? css.slideUp : css.slideDown}`}
              onTouchStart={(e) => (touchY.current = e.touches[0].clientY)}
              onTouchEnd={(e) => {
                if (touchY.current == null) return
                const dy = e.changedTouches[0].clientY - touchY.current
                if (Math.abs(dy) > 60) go(dy < 0 ? 1 : -1)
                touchY.current = null
              }}
            >
              <FeedCard
                key={seriesIdOf(current)}
                item={current}
                active={active}
                onSwitchSeries={go}
              />
            </div>
          )
        )}

        {/* 右侧上下切换 */}
        {items.length > 1 && (
          <div className={css.switcher}>
            <button type="button" onClick={() => go(-1)} disabled={pos <= 0} aria-label="上一部">↑</button>
            <button type="button" onClick={() => go(1)} disabled={pos >= items.length - 1} aria-label="下一部">↓</button>
          </div>
        )}
      </div>

      <div className={css.topBar}>
        <div className={css.tabs} role="tablist" aria-label="推荐分组">
          {visibleGroups.map((g) => (
            <button
              key={g.key}
              type="button"
              role="tab"
              aria-selected={g.key === group}
              className={g.key === group ? `${css.tab} ${css.tabOn}` : css.tab}
              onClick={() => switchGroup(g.key)}
            >
              {g.label}
            </button>
          ))}
        </div>
        <span className={css.counter}>{listLen ? `${pos + 1} / ${listLen}` : ''}</span>
      </div>
    </div>
  )
}
