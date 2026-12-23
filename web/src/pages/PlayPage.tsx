import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import {
  api,
  accountApi,
  coreUrl,
  streamUrl,
  vstreamUrl,
  QUALITIES,
  type CommentItem,
  type DanmakuItem,
  type Episode,
  type PlayState,
  type Quality,
  type SeriesDetail,
} from '../api'
import { goBack, navigate, useRoute } from '../app/router'
import {
  applyWindowMode,
  desktopRuntime,
  isDragInteractive,
  setFrameFill,
  setMainAlwaysOnTop,
  titlebarInvoke,
  useCompact,
  useFrameFill,
  useImmersive,
  useMainAlwaysOnTop,
} from '../app/windowMode'
import { toggleMoyu, useMoyu } from '../app/moyu'
import {
  endPlaySession,
  getPlaySettings,
  setPlayIdentity,
  setResumeCard,
} from '../app/playSession'
import { EmojiText, useEmojiPictures } from '../app/emoji'
import { getEpisodesCached, warmDebug, warmVStream } from '../app/prefetch'
import {
  fmtClock,
  loadAutoNext,
  loadBoostMul,
  loadBoostOn,
  loadDefQuality,
  loadDefRate,
  loadDebug,
  loadDebugLevel,
  loadDuration,
  loadGuides,
  loadHudHide,
  loadPanelTransparency,
  loadPosition,
  notifyHistoryChanged,
  PLAY_RATES,
  saveAutoNext,
  saveBoostMul,
  saveBoostOn,
  saveDefQuality,
  saveDefRate,
  saveDebug,
  saveDuration,
  saveGuides,
  saveHudHide,
  saveLastEpisode,
  savePanelTransparency,
  savePosition,
} from '../app/playback'
import { ArtStage } from './ArtStage'
import { PlaySidePanel, type Tab as SideTab } from './PlaySidePanel'
import { DanmakuLayer } from './DanmakuLayer'
import { DmHeatmap } from './DmHeatmap'
import { HudBadge } from '../components/HudBadge'
import { pickBadge } from '../components/pickBadge'
import { isLoggedIn, useAccount } from '../app/accountStore'
import type Artplayer from 'artplayer'
import css from './PlayPage.module.css'

/** HUD 数字紧凑格式：过万 x.x万、过亿 x.x亿 */
function fmtHud(n?: number | null): string {
  const v = Number(n) || 0
  if (v >= 100_000_000) return `${(v / 100_000_000).toFixed(1).replace(/\.0$/, '')}亿`
  if (v >= 10_000) return `${(v / 10_000).toFixed(1).replace(/\.0$/, '')}万`
  return String(v)
}

/** 点赞是分集维度；官方写接口未接通前，先按 episodeId 存在本机。 */
const EP_LIKE_KEY = 'hg-desktop.like.episode'
function readLikedEpisodeIds(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(EP_LIKE_KEY) || '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}
function writeLikedEpisodeIds(ids: string[]) {
  try {
    localStorage.setItem(EP_LIKE_KEY, JSON.stringify(ids))
  } catch {
    /* 隐私模式等场景忽略 */
  }
}

type Phase = 'meta' | 'preparing' | 'ready' | 'error'

/** 准备轮询的最长等待：整集下载 + 解密重封装，给足 2 分钟 */
const PREPARE_TIMEOUT = 120_000
const STATUS_INTERVAL = 700
const SAVE_INTERVAL = 3_000
const SYNC_INTERVAL = 15_000

/** 弹幕设置：字段与旧工程一致，方便本机老存档直接迁移过来 */
type DmSet = {
  on: boolean
  opacity: number
  size: number
  speed: number
  area: number
  lanes: number
  block: string
  merge: boolean
}

const DM_DEFAULT: DmSet = {
  on: true,
  opacity: 80,
  size: 30,
  speed: 1,
  area: 0.5,
  lanes: 12,
  block: '',
  merge: true,
}

/** 同一句话在该窗口内重复出现时合并成一条并计 ×N */
const DM_MERGE_MS = 5000

const dmAreaLabel = (a: number) =>
  a >= 1 ? '全屏' : a <= 0.25 ? '1/4 屏' : a === 0.5 ? '半屏' : '3/4 屏'

const dmKeywords = (block: string) =>
  String(block || '')
    .split(/[,，、;；\s]+/)
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean)

/** 合并重复：同文本、5 秒窗口内的相邻条目并成一条，累计 count */
function mergeDup(list: DanmakuItem[]): DanmakuItem[] {
  const out: DanmakuItem[] = []
  const lastAt = new Map<string, number>()
  const slot = new Map<string, DanmakuItem>()
  for (const d of list) {
    const prev = lastAt.get(d.text) ?? -Infinity
    if (d.offset_ms - prev <= DM_MERGE_MS) {
      const hit = slot.get(d.text)
      if (hit) {
        hit.count = (hit.count ?? 1) + 1
        lastAt.set(d.text, d.offset_ms)
        continue
      }
    }
    const item: DanmakuItem = { ...d, count: 1 }
    out.push(item)
    slot.set(d.text, item)
    lastAt.set(d.text, d.offset_ms)
  }
  return out
}

export function PlayPage({
  floating = false,
  onEndFloating,
}: {
  /** 应用内全局小窗（watch 模式离开 /play 后由 AppShell 常驻渲染） */
  floating?: boolean
  /** 小窗点 X 结束会话时通知 AppShell 卸载常驻层 */
  onEndFloating?: () => void
} = {}) {
  const route = useRoute()
  const urlSeriesId = route.segments[1] ?? ''
  const urlNumber = Math.max(1, Number(route.segments[2]) || 1)
  // watch 常驻离开 /play 后全局路由变成其他页面：冻结最后一次播放的剧/集号，
  // 避免详情与选集 effect 因 seriesId 变化而重置、打断小窗播放。
  const [lockedRoute, setLockedRoute] = useState({ seriesId: urlSeriesId, routeNumber: urlNumber })
  useEffect(() => {
    if (route.group === 'play' && urlSeriesId) {
      setLockedRoute({ seriesId: urlSeriesId, routeNumber: urlNumber })
    }
  }, [route.group, urlSeriesId, urlNumber])
  const seriesId = route.group === 'play' ? urlSeriesId : lockedRoute.seriesId
  const routeNumber = route.group === 'play' ? urlNumber : lockedRoute.routeNumber

  const [detail, setDetail] = useState<SeriesDetail | null>(null)
  const [eps, setEps] = useState<Episode[]>([])
  const [idx, setIdx] = useState(0)
  const [metaErr, setMetaErr] = useState('')

  /* 当前倍速/清晰度只在本次播放生效，初值取「默认」；切换不回写默认 */
  const [defRate, setDefRate] = useState<number>(loadDefRate)
  const [defQuality, setDefQuality] = useState<Quality>(loadDefQuality)
  const [quality, setQuality] = useState<Quality>(defQuality)
  const [rate, setRate] = useState<number>(defRate)
  const [autoNext, setAutoNext] = useState<boolean>(loadAutoNext)
  const [hudHide, setHudHide] = useState<number>(loadHudHide)
  const [panelTransparency, setPanelTransparency] = useState<number>(loadPanelTransparency)
  const [boostOn, setBoostOn] = useState<boolean>(loadBoostOn)
  const [boostMul, setBoostMul] = useState<number>(loadBoostMul)
  /* 开发选项：显示布局参考线 / 调试浮层 */
  const [guides, setGuides] = useState<boolean>(loadGuides)
  const [dbg, setDbg] = useState<boolean>(loadDebug)
  const [dbgTick, setDbgTick] = useState(0)
  /* 调试浮层采样值：详细档的内核/同步状态（帧率走 ref，避免多一次 render） */
  const [dbgFx, setDbgFx] = useState({ core: '—', sync: '—' })
  const [loadMs, setLoadMs] = useState(0)
  const [boosting, setBoosting] = useState(false)
  const [showPlaySet, setShowPlaySet] = useState(false)
  const [phase, setPhase] = useState<Phase>('meta')
  const [prep, setPrep] = useState(0)
  /* 准备遮罩延迟出现：切集时先沿用上一帧画面，短等待不再闪一屏转圈 */
  const [prepMaskOn, setPrepMaskOn] = useState(false)
  const [errMsg, setErrMsg] = useState('')
  const [retryTick, setRetryTick] = useState(0)
  /* 标记走旧「整集下载/重封装」兜底链路的分集；空表示默认流式代理 */
  const [legacyEp, setLegacyEp] = useState('')

  const [src, setSrc] = useState('')
  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(true)
  const [current, setCurrent] = useState(0)
  const [duration, setDuration] = useState(0)
  /* 视频原始分辨率：弹幕只飞在真实画面里，不铺到左右黑边 */
  const [vidSize, setVidSize] = useState({ w: 720, h: 1280 })
  /* 真实分辨率是否已拿到：拿到前不按默认 720×1280 去收窗口，避免先竖后横跳一下 */
  const [ratioKnown, setRatioKnown] = useState(false)
  /* 弹幕 */
  const [dm, setDm] = useState<DanmakuItem[]>([])
  /* 弹幕偏好：开关 / 不透明度 / 字号 / 速度 / 区域 / 行数 / 屏蔽词 / 合并 / 清屏 */
  const [dmSet, setDmSet] = useState<DmSet>(() => {
    try {
      const raw = localStorage.getItem('hongguo.dmSet')
      if (raw) {
        const p = JSON.parse(raw) as Record<string, unknown>
        /* 只认新结构（带 size）；上一版的 opacity 是 0~1、没有 size，直接回默认免得读成 85 倍 */
        if (typeof p.size === 'number') return { ...DM_DEFAULT, ...(p as Partial<DmSet>) }
      }
    } catch {
      /* 脏数据就回落默认 */
    }
    return { ...DM_DEFAULT, on: localStorage.getItem('hongguo.dmOn') !== '0' }
  })
  /* 控件区里的弹幕设置面板 / 发弹幕输入条 */
  const [showDmSet, setShowDmSet] = useState(false)
  /* 画面铺满：共享状态，AppShell 据此一并隐藏桌面 chrome；仅内存态，默认关 */
  const frameFill = useFrameFill()
  const [dmFocus, setDmFocus] = useState(false)
  const [dmText, setDmText] = useState('')
  const [dmSending, setDmSending] = useState(false)
  const [dmTip, setDmTip] = useState('')
  /* 弹幕表情面板：字节系图片短码，选中插进输入框 */
  const [showDmEmoji, setShowDmEmoji] = useState(false)
  const dmInputRef = useRef<HTMLInputElement | null>(null)
  const dmFieldRef = useRef<HTMLDivElement | null>(null)
  const emojiPics = useEmojiPictures()
  const [seeking, setSeeking] = useState<number | null>(null)
  const [buffered, setBuffered] = useState(0)

  /* 开发选项：调试浮层每 500ms 刷新一次数值 */
  useEffect(() => {
    if (!dbg) return
    const t = window.setInterval(() => setDbgTick((v) => v + 1), 500)
    return () => window.clearInterval(t)
  }, [dbg])

  /* 调试采样：帧率按 500ms tick 差分；仅详细档每 2s 探一次内核与同步状态，失败静默 */
  useEffect(() => {
    if (!dbg) return
    const v = artRef.current?.video as HTMLVideoElement | undefined
    const q = v?.getVideoPlaybackQuality?.()
    const now = performance.now()
    const s = dbgSampleRef.current
    const fps = s.at && q ? Math.max(0, (q.totalVideoFrames - s.frames) / ((now - s.at) / 1000)) : 0
    s.frames = q?.totalVideoFrames ?? 0
    s.at = now
    s.fps = fps
    if (loadDebugLevel() !== 'full' || Date.now() - s.coreAt < 2000) return
    s.coreAt = Date.now()
    void (async () => {
      const started = performance.now()
      try {
        const root = await coreUrl()
        const res = await fetch(`${root}/api/health`, { cache: 'no-store' })
        setDbgFx((prev) => ({ ...prev, core: res.ok ? `在线 · ${Math.round(performance.now() - started)}ms` : `HTTP ${res.status}` }))
      } catch {
        setDbgFx((prev) => ({ ...prev, core: '离线' }))
      }
      try {
        const st = await accountApi.syncState()
        setDbgFx((prev) => ({ ...prev, sync: `待推 ${st.pending ?? 0} · 失败 ${(st.failed ?? []).length}` }))
      } catch {
        /* 未登录或内核忙时静默 */
      }
    })()
  }, [dbg, dbgTick])

  /* 开发选项：参考线是全局开关，只同步 html 属性；离开播放页不清除，
     这样首页/我的等页面也能继续显示布局参考线。首屏由 main.tsx 初始化。 */
  useEffect(() => {
    const el = document.documentElement
    if (guides) el.dataset.hgGuides = '1'
    else delete el.dataset.hgGuides
  }, [guides])

  /* 右侧抽屉一律默认关闭，不再读取旧的 hg.play.drawer 偏好 */
  const [showEps, setShowEps] = useState(false)
  const [showQuality, setShowQuality] = useState(false)
  const [showRate, setShowRate] = useState(false)
  const [controlsOn, setControlsOn] = useState(true)
  // 由 <video> 的 volumechange 同步；默认静音起播时 HUD 显示「开启声音」入口
  const [muted, setMuted] = useState(false)

  /* 任一浮层/输入态打开：滚轮切集、控件自动隐藏等全局手势都要让位。
     与 pokeControls 里的「钉住控件」口径保持一致。 */
  const overlayOpen = showEps || showQuality || showRate || showDmSet || showPlaySet || dmFocus || showDmEmoji

  // HUD 互动按钮：抽屉 tab、剧级评论数、收藏 / 点赞态
  const [sideTab, setSideTab] = useState<SideTab>('eps')
  const [hudCmt, setHudCmt] = useState<number | null>(null)
  const [favOn, setFavOn] = useState(false)
  const [favBusy, setFavBusy] = useState(false)
  const [liked, setLiked] = useState(false)
  const [hotCmt, setHotCmt] = useState<CommentItem | null>(null)

  const artRef = useRef<Artplayer | null>(null)
  const hideTimer = useRef<number | undefined>(undefined)
  const seekAtRef = useRef(0)
  const currentRef = useRef(0)
  const durationRef = useRef(0)
  const lastSaveRef = useRef(0)
  const lastSyncRef = useRef(0)
  /* 续期预热：当前集播到 30% / 65% 时各补一次探测，防止长剧的下一集路由被内核 LRU 淘汰 */
  const warmRenewRef = useRef({ epId: '', stage: 0 })
  /* 调试：本集准备起点 → 首次 onPlay 的耗时，以及帧率/内核轮询的采样状态 */
  const prepStartRef = useRef(0)
  const startupRef = useRef(0)
  const dbgSampleRef = useRef({ frames: 0, at: 0, coreAt: 0, fps: 0 })
  const ep = eps[idx]

  currentRef.current = current
  durationRef.current = duration

  /* 按剧记住当前集号：切集 / 自动连播 / 外部带集进入都会更新，供详情页“继续播放” */
  useEffect(() => {
    if (seriesId && ep?.number) saveLastEpisode(seriesId, ep.number)
  }, [seriesId, ep?.number])

  const loggedIn = useAccount(isLoggedIn)
  const openLogin = useAccount((s) => s.openLogin)

  // 点赞是分集态：切集后按 episodeId 从 localStorage 读回。
  useEffect(() => {
    setLiked(Boolean(ep?.id) && readLikedEpisodeIds().includes(ep.id))
  }, [ep?.id])

  /* 收藏态两路取并集：
     - /api/sync/status 读本地快照，含「已收藏但还没推到云端」的 outbox 投影，不走外网；
     - /api/mine/collect 读官方实时列表，补上快照过期 / 手机上刚收藏的部分。
     只认一边都会漏：快照可能旧，官方列表看不到排队中的本地改动。 */
  useEffect(() => {
    if (!loggedIn) {
      setFavOn(false)
      return
    }
    setFavOn(false)
    let alive = true
    void Promise.allSettled([accountApi.syncStatus(seriesId), accountApi.collect()]).then(
      ([snap, cloud]) => {
        if (!alive) return
        const fromSnap = snap.status === 'fulfilled' && Boolean(snap.value.collect)
        const fromCloud =
          cloud.status === 'fulfilled' &&
          (cloud.value.items ?? []).some((it) => it.series_id === seriesId)
        setFavOn(fromSnap || fromCloud)
      },
    )
    return () => {
      alive = false
    }
  }, [loggedIn, seriesId])

  // 点赞数是分集维度，只展示当前集 digg_count。
  const likeBase = ep?.digg_count || 0

  // 左下 HUD 标签：取详情分类前 4 个
  const hudTags = useMemo(() => (detail?.cats ?? []).slice(0, 4), [detail])
  const hudBadge = useMemo(
    () => (detail ? pickBadge(detail, { hotAt: 20_000_000 }) : undefined),
    [detail],
  )

  // 左下 HUD 热评：取本集点赞最高的一条（与旧客户端一致，排除本机“我”）
  useEffect(() => {
    const eid = ep?.id
    if (!seriesId || !eid) {
      setHotCmt(null)
      return
    }
    let alive = true
    setHotCmt(null)
    void api
      .episodeComments(seriesId, eid, '', 30)
      .then((p) => {
        if (!alive) return
        let best: CommentItem | null = null
        for (const c of p.items ?? []) {
          if (!(c.text || '').trim() || c.user === '我') continue
          if (!best || (c.likes || 0) > (best.likes || 0)) best = c
        }
        if (best) {
          setHotCmt({ ...best, text: best.text.replace(/\s+/g, ' ').trim() })
        }
      })
      .catch(() => {
        if (alive) setHotCmt(null)
      })
    return () => {
      alive = false
    }
  }, [seriesId, ep?.id])

  /* ---------- 详情 + 选集 ---------- */
  useEffect(() => {
    let alive = true
    setDetail(null)
    setEps([])
    setMetaErr('')
    void (async () => {
      try {
        const [d, e] = await Promise.all([api.series(seriesId), getEpisodesCached(seriesId)])
        if (!alive) return
        setDetail(d)
        setEps(e)
      } catch (e) {
        if (alive) setMetaErr(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      alive = false
    }
  }, [seriesId])

  /* 路由集号（外部进入 / 浏览器前进后退）定位到具体集；内部切集走 replaceState，不触发这里 */
  useEffect(() => {
    if (!eps.length) return
    const hit = eps.findIndex((e) => e.number === routeNumber)
    const target = hit >= 0 ? hit : Math.min(routeNumber - 1, eps.length - 1)
    setIdx((prev) => {
      const cur = eps[prev]
      if (cur && (cur.number === routeNumber || (hit < 0 && prev === target))) return prev
      return Math.max(0, target)
    })
  }, [eps, routeNumber])

  /* ---------- 进度落盘 + 回传 ---------- */
  const flushProgress = useCallback(
    (epId?: string, sec?: number, dur?: number) => {
      const id = epId ?? ep?.id
      const t = sec ?? currentRef.current
      const d = dur ?? durationRef.current
      if (!id) return
      savePosition(id, t)
      if (d > 0) saveDuration(id, d)
    },
    [ep?.id],
  )

  const pushHistory = useCallback(
    (epId: string, t: number, d: number, epNumber: number) => {
      if (!seriesId || !epId || d <= 0) return
      void accountApi
        .syncHistory({
          series_id: seriesId,
          episode_id: epId,
          title: detail?.title,
          cover: detail?.cover_url,
          sub: `第${epNumber}集`,
          position_ms: Math.round(t * 1000),
          duration_ms: Math.round(d * 1000),
          episode_index: epNumber,
        })
        .catch(() => undefined)
    },
    [seriesId, detail],
  )

  /* 离开播放页时把最后位置存掉并推一次，再通知历史页刷新（切集不重复通知） */
  const flushRef = useRef(flushProgress)
  flushRef.current = flushProgress
  const pushRef = useRef(pushHistory)
  pushRef.current = pushHistory
  const epRef = useRef<Episode | undefined>(ep)
  epRef.current = ep
  const detailRef = useRef<SeriesDetail | null>(detail)
  detailRef.current = detail
  const seriesIdRef = useRef(seriesId)
  seriesIdRef.current = seriesId
  // 显式 X 结束时为 true：resume 模式也不再生成续播卡片。
  const endSessionRef = useRef(false)
  useEffect(() => {
    return () => {
      flushRef.current()
      const e = epRef.current
      if (e && currentRef.current > 3 && durationRef.current > 0) {
        pushRef.current(e.id, currentRef.current, durationRef.current, e.number)
      }
      // resume（暂存进度）模式：非显式结束的卸载（返回/导航/关开关）生成恢复卡片。
      const cfg = getPlaySettings()
      if (cfg.enabled && cfg.mode === 'resume' && !endSessionRef.current && e) {
        const d = durationRef.current
        setResumeCard({
          seriesId: seriesIdRef.current,
          epId: e.id,
          epNumber: e.number,
          title: detailRef.current?.title ?? '',
          cover: detailRef.current?.cover_url,
          current: currentRef.current,
          duration: d > 0 ? d : 0,
          savedAt: Date.now(),
        })
      }
      notifyHistoryChanged()
    }
  }, [])

  /* 准备遮罩：已有画面（切集/换清晰度）时延迟 200ms 再盖遮罩，首次进入立刻提示 */
  useEffect(() => {
    if (phase !== 'preparing') {
      setPrepMaskOn(false)
      return
    }
    if (!src) {
      setPrepMaskOn(true)
      return
    }
    const t = window.setTimeout(() => setPrepMaskOn(true), 200)
    return () => window.clearTimeout(t)
  }, [phase, src])

  /* ---------- 准备 + 轮询 ---------- */
  useEffect(() => {
    if (!ep) return
    const epId = ep.id
    seekAtRef.current = loadPosition(epId)
    // 不卸载 ArtStage：保留同一个 <video> 实例，新地址就绪后走 switchUrl，减少切集黑场。
    try {
      artRef.current?.pause?.()
    } catch {
      /* ignore */
    }
    setCurrent(0)
    setDuration(loadDuration(epId))
    setBuffered(0)
    setSeeking(null)
    setBuffering(true)
    setErrMsg('')
    setPhase('preparing')
    setPrep(0)
    prepStartRef.current = Date.now()
    startupRef.current = 0

    let alive = true
    let timer: number | undefined
    let tries = 0
    let netFails = 0
    const started = Date.now()

    /* 预热相邻两集（上一集 + 下一集），失败不影响当前集。
       必须放在下面流式分支的提前 return 之前，否则默认路径永远不会预热。 */
    for (const neighbor of [eps[idx - 1], eps[idx + 1]]) {
      if (neighbor) void warmVStream(neighbor.id, quality)
    }

    // 默认走本地流式解密代理（边下边播 + Range，无需等整集重封装）。
    // 仅当本集流式失败被标记（legacyEp === epId）时，才落到下面的旧链路。
    if (legacyEp !== epId) {
      vstreamUrl(epId, quality)
        .then((url) => {
          if (!alive) return
          setPrep(1)
          setSrc(url)
          setPhase('ready')
          setLoadMs(Date.now() - started)
        })
        .catch(() => {
          if (alive) setLegacyEp(epId)
        })
      return () => {
        alive = false
        if (timer) window.clearTimeout(timer)
      }
    }

    const giveUp = (msg: string) => {
      if (!alive) return
      setPhase('error')
      setErrMsg(msg)
    }

    const tick = async () => {
      if (!alive) return
      try {
        const st: PlayState = await api.playStatus(epId, quality)
        if (!alive) return
        if (typeof st.progress === 'number') setPrep(st.progress)
        if (st.duration && st.duration > 0) setDuration(st.duration / 1000)

        if (st.status === 'ready' && st.url) {
          setPrep(1)
          const url = await streamUrl(epId, quality, st.size)
          if (!alive) return
          setSrc(url)
          setPhase('ready')
          setLoadMs(Date.now() - started)
          return
        }
        if (st.status === 'failed') {
          if (tries < 5) {
            tries += 1
            setErrMsg(`解析失败，第 ${tries}/5 次重试…`)
            void api.preparePlay(epId, quality).catch(() => undefined)
            timer = window.setTimeout(tick, 900 * tries)
            return
          }
          giveUp(st.error || '这一集暂时解析不出来')
          return
        }
        if (Date.now() - started > PREPARE_TIMEOUT) {
          giveUp('准备超时，检查网络后重试')
          return
        }
        setErrMsg('')
        timer = window.setTimeout(tick, STATUS_INTERVAL)
      } catch {
        if (!alive) return
        netFails += 1
        if (netFails > 5) {
          giveUp('连不上本地内核，请确认内核已启动')
          return
        }
        setErrMsg(`内核连接中，第 ${netFails}/5 次重试…`)
        timer = window.setTimeout(tick, Math.min(700 * netFails, 4000))
      }
    }

    timer = window.setTimeout(tick, 400)

    return () => {
      alive = false
      if (timer) window.clearTimeout(timer)
    }
    // retryTick：手动重试时重跑；idx/quality 变化自然重跑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ep?.id, quality, retryTick, legacyEp])

  /* ---------- 播放控制 ---------- */
  const pokeControls = useCallback(() => {
    setControlsOn(true)
    window.clearTimeout(hideTimer.current)
    /* 0 = 常显：不排自动隐藏定时器 */
    if (hudHide <= 0) return
    hideTimer.current = window.setTimeout(() => {
      const a = artRef.current
      /* 弹幕/播放设置/发送条打开时钉住控件，别让用户填到一半消失 */
      if (
        a && a.video && !a.video.paused &&
        !showEps && !showQuality && !showRate && !showDmSet && !showPlaySet && !dmFocus && !showDmEmoji
      ) {
        setControlsOn(false)
        setShowQuality(false)
        setShowRate(false)
      }
    }, hudHide * 1000)
  }, [showEps, showQuality, showRate, showDmSet, showPlaySet, dmFocus, showDmEmoji, hudHide])

  /* 静音起播时点一下开启声音；ArtPlayer 的 muted setter 会触发 volumechange，
     HUD 的静音按钮随之自动收起。 */
  const unmute = () => {
    const a = artRef.current
    if (!a) return
    a.muted = false
    pokeControls()
  }

  useEffect(() => {
    pokeControls()
    return () => window.clearTimeout(hideTimer.current)
  }, [playing, phase, pokeControls])

  /* 播放设置与其它弹层互斥：打开任一旧菜单时收起设置面板 */
  useEffect(() => {
    if (showRate || showQuality || showDmSet) setShowPlaySet(false)
  }, [showRate, showQuality, showDmSet])

  const togglePlay = useCallback(() => {
    const a = artRef.current
    if (!a || phase !== 'ready') return
    if (a.video?.paused) void a.play().catch(() => undefined)
    else a.pause()
  }, [phase])

  const seekTo = useCallback((sec: number) => {
    const a = artRef.current
    const d = durationRef.current || a?.duration || 0
    const t = Math.min(Math.max(0, sec), d)
    currentRef.current = t
    setCurrent(t)
    if (a && Number.isFinite(a.duration)) a.currentTime = t
  }, [])

  const goEp = useCallback(
    (target: number) => {
      if (target < 0 || target >= eps.length || target === idx) return
      flushProgress()
      if (ep && currentRef.current > 3 && durationRef.current > 0) {
        pushHistory(ep.id, currentRef.current, durationRef.current, ep.number)
      }
      setShowQuality(false)
      setShowRate(false)
      setIdx(target)
      const e = eps[target]
      if (e) {
        // 不堆浏览器历史：replaceState 改地址，返回键直接回详情页
        window.history.replaceState(null, '', `#/play/${seriesId}/${e.number}`)
      }
    },
    [eps, idx, seriesId, ep, flushProgress, pushHistory],
  )

  /* ---------- HUD 互动按钮：收藏 / 点赞 / 评论 / 选集 ---------- */
  const openHudTab = useCallback(
    (t: SideTab) => {
      // 画面铺满是纯观看态：不提供抽屉，任何残留入口都不再响应
      if (frameFill) return
      setShowEps(true)
      setSideTab(t)
      pokeControls()
    },
    [pokeControls, frameFill],
  )

  const toggleFav = useCallback(async () => {
    if (!loggedIn) {
      openLogin()
      return
    }
    if (favBusy) return
    const next = !favOn
    setFavOn(next)
    setFavBusy(true)
    try {
      await accountApi.collectSet(seriesId, next, {
        title: detail?.title,
        cover: detail?.cover_url,
        episode_cnt: detail?.episode_count,
      })
    } catch {
      // 写失败回滚乐观态
      setFavOn(!next)
    } finally {
      setFavBusy(false)
    }
  }, [loggedIn, openLogin, favBusy, favOn, seriesId, detail])

  const toggleLike = useCallback(() => {
    if (!loggedIn) {
      openLogin()
      return
    }
    const epId = ep?.id
    if (!epId) return
    setLiked((cur) => {
      const next = !cur
      const ids = new Set(readLikedEpisodeIds())
      if (next) ids.add(epId)
      else ids.delete(epId)
      writeLikedEpisodeIds([...ids])
      return next
    })
  }, [loggedIn, openLogin, ep?.id])

  /* ---------- 弹幕 ---------- */
  /* 换集/拿到时长后拉一次；内核按 30 秒窗口并发取回再合并排序 */
  useEffect(() => {
    const id = ep?.id
    if (!seriesId || !id) {
      setDm([])
      return
    }
    let alive = true
    api
      .danmaku(seriesId, id, duration || 300)
      .then((r) => {
        if (!alive) return
        /* 内核按 30 秒窗口多工位并发拉，同一 id 会重复几份，这里去重 */
        const seen = new Set<string>()
        const list: DanmakuItem[] = []
        for (const d of r.items ?? []) {
          if (!d.text || seen.has(d.id)) continue
          seen.add(d.id)
          list.push(d)
        }
        setDm(list)
      })
      .catch(() => {
        if (alive) setDm([])
      })
    return () => {
      alive = false
    }
  }, [seriesId, ep?.id, duration])

  /* 屏蔽词 + 合并重复：飞屏和抽屉列表共用这一份派生数据 */
  const dmView = useMemo(() => {
    const kws = dmKeywords(dmSet.block)
    const base = kws.length
      ? dm.filter((d) => !kws.some((k) => d.text.toLowerCase().includes(k)))
      : dm
    return dmSet.merge ? mergeDup(base) : base
  }, [dm, dmSet.block, dmSet.merge])

  /* 每帧读一次真实播放时间，弹幕才会顺（currentRef 只有 4Hz） */
  const getVideoTime = useCallback(() => {
    const a = artRef.current
    const t = a?.currentTime
    return typeof t === 'number' && Number.isFinite(t) ? t : currentRef.current
  }, [])

  const patchDmSet = useCallback((p: Partial<DmSet>) => {
    setDmSet((prev) => {
      const next = { ...prev, ...p }
      localStorage.setItem('hongguo.dmSet', JSON.stringify(next))
      return next
    })
  }, [])

  const toggleDm = useCallback(() => {
    patchDmSet({ on: !dmSet.on })
    pokeControls()
  }, [patchDmSet, dmSet.on, pokeControls])

  /* 发弹幕：官方写接口未通，内核落本地池，仅本机可见 */
  const sendDm = useCallback(
    async (text: string) => {
      const body = text.trim()
      if (!body || !ep) return false
      const offset = Math.round((getVideoTime() || 0) * 1000)
      try {
        const r = await api.sendDanmaku({
          series_id: seriesId,
          episode_id: ep.id,
          text: body,
          offset_ms: offset,
        })
        if (r.item) {
          const item: DanmakuItem = { ...r.item, offset_ms: offset, local: true }
          setDm((prev) => [...prev, item].sort((a, b) => a.offset_ms - b.offset_ms))
        }
        return true
      } catch {
        return false
      }
    },
    [ep, seriesId, getVideoTime],
  )

  const submitDm = useCallback(async () => {
    const body = dmText.trim()
    if (!body || dmSending) return
    setDmSending(true)
    const ok = await sendDm(body)
    setDmSending(false)
    if (ok) {
      setDmText('')
      setDmTip('已发送 · 仅本机可见')
      window.setTimeout(() => setDmTip(''), 2400)
    } else {
      setDmTip('发送失败，稍后再试')
    }
  }, [dmText, dmSending, sendDm])

  /* 选表情：把 [短码] 插到输入光标处（无选区则追加到末尾），再把焦点和光标还回输入框 */
  const insertDmEmoji = useCallback(
    (code: string) => {
      const el = dmInputRef.current
      const start = el?.selectionStart ?? dmText.length
      const end = el?.selectionEnd ?? dmText.length
      const next = (dmText.slice(0, start) + code + dmText.slice(end)).slice(0, 60)
      setDmText(next)
      requestAnimationFrame(() => {
        if (!el) return
        el.focus()
        const pos = Math.min(start + code.length, next.length)
        el.setSelectionRange(pos, pos)
      })
      pokeControls()
    },
    [dmText, pokeControls],
  )

  /* 表情面板：点输入区/面板以外的地方收起 */
  useEffect(() => {
    if (!showDmEmoji) return
    const onDown = (e: MouseEvent) => {
      if (dmFieldRef.current && !dmFieldRef.current.contains(e.target as Node)) {
        setShowDmEmoji(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [showDmEmoji])

  /* 返回：与全局标题栏的返回按钮共用 router.goBack（后退 + 兜底 replace 到详情），
     避免历史循环；小窗沉浸/画面铺满隐藏标题栏时，播放页自己的 .iconBtn 仍走这里。 */
  const exitPlayer = useCallback(() => {
    goBack(`/series/${seriesId}`)
  }, [seriesId])

  /* 切上一集/下一集：滚轮、触摸板、↑↓ 共用 */
  const stepEp = useCallback(
    (dir: number) => {
      const target = idx + dir
      if (target < 0 || target >= eps.length) return
      goEp(target)
      pokeControls()
    },
    [idx, eps.length, goEp, pokeControls],
  )

  /* 滚轮/触摸板切集：纵向滚一格 = 换一集，420ms 内只认一次，避免触摸板连跳。
     handler 绑在 playerCard 上，菜单面板/弹幕输入都是它的后代，滚动会冒泡上来：
     浮层打开时一律不切集，且再按事件源兜底（面板内部滚动本就该留给面板自己）。 */
  const wheelLockRef = useRef(0)
  const onWheel = useCallback(
    (e: React.WheelEvent) => {
      if (overlayOpen) return
      const el = e.target as HTMLElement | null
      if (el?.closest(`.${css.dmMenu}, .${css.qualityMenu}, .${css.dmField}, .${css.dmEmojiPop}, .${css.sideDrawer}`)) return
      if (Math.abs(e.deltaY) < 6) return
      const now = Date.now()
      if (now - wheelLockRef.current < 420) return
      wheelLockRef.current = now
      stepEp(e.deltaY > 0 ? 1 : -1)
    },
    [stepEp, overlayOpen],
  )

  /* 键盘：空格播放暂停，←/→ 快退快进，↑/↓ 切上下集，Esc 先收菜单再收抽屉 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 应用内小窗浮在其他页面上时，不接管全局键盘，避免和底层页面/输入冲突。
      if (floating) return
      if (e.key === 'Escape') {
        if (showPlaySet) return setShowPlaySet(false)
        if (showDmSet) return setShowDmSet(false)
        if (showQuality) return setShowQuality(false)
        if (showRate) return setShowRate(false)
        if (showEps) return setShowEps(false)
        return
      }
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      // ↑↓ 与滚轮共用切集语义：浮层打开时也一并让位，避免面板里翻页却换了集。
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        if (overlayOpen) return
        e.preventDefault()
        stepEp(e.key === 'ArrowUp' ? -1 : 1)
        return
      }
      if (showQuality || showRate) return
      if (e.code === 'Space') {
        e.preventDefault()
        togglePlay()
        pokeControls()
      } else if (e.key === 'ArrowLeft') {
        seekTo(currentRef.current - 10)
        pokeControls()
      } else if (e.key === 'ArrowRight') {
        seekTo(currentRef.current + 10)
        pokeControls()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePlay, seekTo, pokeControls, showEps, showQuality, showRate, showDmSet, showPlaySet, stepEp, floating, overlayOpen])

  /* 选集面板展开时把当前集滚到可见区（网格在 PlaySidePanel 内） */
  useEffect(() => {
    if (!showEps) return
    const el = document.querySelector<HTMLElement>('[data-eps-grid] [data-current="true"]')
    el?.scrollIntoView({ block: 'center' })
  }, [showEps])

  const handleTime = (a: Artplayer) => {
    const t = a.currentTime || 0
    const d = a.duration || 0
    setCurrent(t)
    const v = a.video as HTMLVideoElement | undefined
    if (d > 0) {
      setDuration(d)
      try {
        setBuffered(v && v.buffered.length ? v.buffered.end(v.buffered.length - 1) / d : 0)
      } catch {
        /* buffered 区间在 seek 瞬间可能失效，忽略 */
      }
    }
    /* 按进度给下一集路由续期：只发一次首字节探测，内核 get() 会刷新 lastUse */
    if (ep && d > 0) {
      if (warmRenewRef.current.epId !== ep.id) warmRenewRef.current = { epId: ep.id, stage: 0 }
      const ratio = t / d
      const stage = ratio >= 0.65 ? 2 : ratio >= 0.3 ? 1 : 0
      if (stage > warmRenewRef.current.stage) {
        warmRenewRef.current.stage = stage
        const neighbor = eps[idx + 1]
        if (neighbor) void warmVStream(neighbor.id, quality, true)
      }
    }
    const now = Date.now()
    if (now - lastSaveRef.current > SAVE_INTERVAL) {
      lastSaveRef.current = now
      if (ep) {
        savePosition(ep.id, t)
        if (d > 0) saveDuration(ep.id, d)
      }
    }
    if (ep && d > 0 && t >= 5 && now - lastSyncRef.current > SYNC_INTERVAL) {
      lastSyncRef.current = now
      pushHistory(ep.id, t, d, ep.number)
    }
  }

  // 沉浸窄窗（compact 小窗）：播放页据此挂窄布局样式。
  const uiImmersive = useImmersive()
  const uiCompact = useCompact()
  // 置顶 / 摸鱼入口只在播放页右上 HUD 提供，标题栏与设置里都不再有这两项。
  const mainTop = useMainAlwaysOnTop()
  const moyu = useMoyu()
  // 小窗模式：任意视频均可手动进入，窗口置顶缩小；切集/连播保持小窗。
  const [compact, setCompact] = useState(false)
  const videoRatio = vidSize.w > 0 && vidSize.h > 0 ? vidSize.w / vidSize.h : null

  // 统一窗口模式：compact 优先，否则常规大窗；画面铺满只按视频比例收窗、不改 UI 模式。
  // 应用内 floating 小窗不改系统窗口尺寸（主窗留给底层页面），强制系统窗口常规态。
  useEffect(() => {
    if (floating) {
      void applyWindowMode({ compact: false, fit: false, ratio: videoRatio })
      return
    }
    void applyWindowMode({ compact, fit: frameFill && ratioKnown, ratio: videoRatio })
  }, [compact, videoRatio, floating, frameFill, ratioKnown])

  // 上报低频播放身份，供 AppShell 常驻 mini 层 / 恢复路由使用。
  useEffect(() => {
    if (!seriesId || !ep) return
    setPlayIdentity({
      seriesId,
      epId: ep.id,
      epNumber: ep.number,
      title: detail?.title ?? '',
      cover: detail?.cover_url,
      ratio: videoRatio,
    })
  }, [seriesId, ep, detail?.title, detail?.cover_url, videoRatio])

  // 应用内小窗：点还原回到大播放页；X 显式结束并通知外壳卸载。
  const expandFromFloating = useCallback(() => {
    if (!seriesId) return
    navigate(`/play/${seriesId}/${ep?.number ?? routeNumber}`)
  }, [seriesId, ep?.number, routeNumber])

  const endFloating = useCallback(() => {
    endSessionRef.current = true
    endPlaySession()
    onEndFloating?.()
  }, [onEndFloating])

  // 离开播放页（播放页不进 KeepAlive，切走即卸载）：恢复常规窗口并取消置顶。
  useEffect(() => () => {
    void applyWindowMode({ compact: false, fit: false })
    setFrameFill(false)
  }, [])

  const exitCompact = useCallback(() => setCompact(false), [])

  const toggleCompact = useCallback(() => {
    setCompact((v) => {
      const next = !v
      if (next) {
        // 进入小窗前收起所有浮层/抽屉，避免窄窗里残留大面板。
        setShowEps(false)
        setShowQuality(false)
        setShowRate(false)
        setShowDmSet(false)
        setShowPlaySet(false)
      }
      return next
    })
    pokeControls()
  }, [pokeControls])

  /* 顶部空白/标题区拖拽移动窗口。
     小窗沉浸态 / 画面铺满下 AppShell 的 TopBar 已隐藏，这条 topRow 就是唯一可拖区域，
     因此沿用与 TopBar 相同的自绘拖拽（drag_begin / drag_move / drag_end）；
     不能用 Tauri 的 startDragging()：异步 IPC 调 performWindowDragWithEvent
     在 macOS WKWebView 上会被 AppKit 拒绝（见 src-tauri/src/main.rs 头部注释）。 */
  const topDragRef = useRef(false)
  const onTopDragDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    // 应用内小窗是页面内浮层，不能拖整个系统窗口。
    if (e.button !== 0 || floating || isDragInteractive(e.target)) return
    topDragRef.current = true
    titlebarInvoke('drag_begin')
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* 捕获失败也不影响拖窗：Rust 侧按系统光标位置算位移 */
    }
  }, [floating])
  const onTopDragMove = useCallback(() => {
    if (topDragRef.current) titlebarInvoke('drag_move')
  }, [])
  const onTopDragEnd = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (!topDragRef.current) return
    topDragRef.current = false
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
    titlebarInvoke('drag_end')
  }, [])

  const handleMeta = (a: Artplayer) => {
    const d = a.duration || 0
    if (d > 0) {
      setDuration(d)
      if (ep) saveDuration(ep.id, d)
    }
    const v = a.video as HTMLVideoElement | undefined
    if (v?.videoWidth && v?.videoHeight) {
      setVidSize({ w: v.videoWidth, h: v.videoHeight })
      setRatioKnown(true)
    }
    const start = seekAtRef.current
    if (start > 3 && d > 0 && start < d - 2) {
      a.currentTime = start
      currentRef.current = start
      setCurrent(start)
    }
    void a.play?.().catch(() => {
      /* 自动播放被拦：显示大播放按钮，等用户点 */
    })
  }

  const handleEnded = () => {
    if (autoNext && idx < eps.length - 1) goEp(idx + 1)
  }

  /* 当前倍速/清晰度只作用于本次，不回写默认 */
  const changeRate = (r: number) => {
    setRate(r)
    setShowRate(false)
  }

  const toggleAutoNext = () => {
    setAutoNext((v) => {
      saveAutoNext(!v)
      return !v
    })
  }

  const patchHudHide = (s: number) => {
    setHudHide(s)
    saveHudHide(s)
    pokeControls()
  }
  const patchPanelTransparency = (v: number) => {
    setPanelTransparency(v)
    savePanelTransparency(v)
  }
  const patchBoostOn = (on: boolean) => {
    setBoostOn(on)
    saveBoostOn(on)
    if (!on) endBoost()
  }
  const patchBoostMul = (v: number) => {
    setBoostMul(v)
    saveBoostMul(v)
  }
  const patchDebug = (on: boolean) => {
    setDbg(on)
    saveDebug(on)
  }
  const patchGuides = (on: boolean) => {
    setGuides(on)
    saveGuides(on)
  }
  const patchDefRate = (r: number) => {
    setDefRate(r)
    saveDefRate(r)
  }
  const patchDefQuality = (q: Quality) => {
    setDefQuality(q)
    saveDefQuality(q)
  }

  const resetPlaySet = () => {
    setAutoNext(true); saveAutoNext(true)
    setHudHide(3); saveHudHide(3)
    setPanelTransparency(40); savePanelTransparency(40)
    setBoostOn(true); saveBoostOn(true)
    setBoostMul(3); saveBoostMul(3)
    setDefRate(1.25); saveDefRate(1.25)
    setDefQuality('720p'); saveDefQuality('720p')
    setRate(1.25)
    setQuality('720p')
    pokeControls()
  }

  /* ---------- 长按画面临时倍速 ---------- */
  const pressTimer = useRef<number | undefined>(undefined)
  const longFired = useRef(false)
  const pressXY = useRef({ x: 0, y: 0 })
  const savedRate = useRef(1)

  const clearPressTimer = () => window.clearTimeout(pressTimer.current)

  const endBoost = useCallback(() => {
    clearPressTimer()
    const a = artRef.current
    if (a?.video && boosting) {
      a.playbackRate = savedRate.current
    }
    if (boosting) setBoosting(false)
  }, [boosting])

  const onStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!boostOn || e.button !== 0 || !playing) return
    longFired.current = false
    pressXY.current = { x: e.clientX, y: e.clientY }
    clearPressTimer()
    pressTimer.current = window.setTimeout(() => {
      const a = artRef.current
      if (!a?.video) return
      longFired.current = true
      savedRate.current = a.playbackRate || rate
      a.playbackRate = boostMul
      setBoosting(true)
    }, 260)
  }
  const onStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pressTimer.current == null || longFired.current) return
    const dx = e.clientX - pressXY.current.x
    const dy = e.clientY - pressXY.current.y
    if (Math.hypot(dx, dy) > 10) clearPressTimer()
  }
  const onStagePointerUp = () => {
    clearPressTimer()
    if (longFired.current) {
      const a = artRef.current
      if (a?.video) a.playbackRate = savedRate.current
      setBoosting(false)
      /* 吞掉长按后紧随的 click，避免触发暂停；click 里也会兜底 */
      window.setTimeout(() => { longFired.current = false }, 0)
    }
  }

  const toggleFullscreen = () => {
    const a = artRef.current
    if (!a) return
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    else {
      try {
        a.fullscreen = true
      } catch {
        /* 内核全屏不可用时忽略 */
      }
    }
  }

  const changeQuality = (q: Quality) => {
    setQuality(q)
    setShowQuality(false)
    // effect 依赖 quality 会重新 prepare；进度按 episodeId 已落盘，ready 后自动 seek
  }

  const retry = () => {
    // 手动重试优先重新尝试更快的流式链路
    setLegacyEp('')
    setRetryTick((n) => n + 1)
  }

  const progressRatio = duration > 0 ? (seeking ?? current) / duration : 0
  const seekLabel = seeking != null ? seeking : current

  const onScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const track = e.currentTarget
    const apply = (clientX: number) => {
      const r = track.getBoundingClientRect()
      const ratio = Math.min(1, Math.max(0, (clientX - r.left) / r.width))
      setSeeking(ratio * durationRef.current)
    }
    apply(e.clientX)
    const move = (ev: PointerEvent) => apply(ev.clientX)
    const up = (ev: PointerEvent) => {
      const r = track.getBoundingClientRect()
      const ratio = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width))
      const t = ratio * durationRef.current
      seekTo(t)
      if (ep) savePosition(ep.id, t)
      setSeeking(null)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /* 底部“选集”：右栏常驻，仅把当前集滚动到可见区 */
  const focusCurrentEp = useCallback(() => {
    const grid = document.querySelector<HTMLElement>('[data-eps-grid]')
    grid
      ?.querySelector<HTMLElement>('[data-current="true"]')
      ?.scrollIntoView({ block: 'center' })
  }, [])

  const title = detail?.title ?? '加载中…'
  const epLabel = ep ? `第 ${ep.number} 集` : ''
  // 上游集名常常就是「第1集」，和前缀重复时不再追加
  const epName = (ep?.title || '').trim()
  const epNameRedundant = /^第\s*\d+\s*集$/.test(epName)
  const epSuffix = epName && !epNameRedundant ? ` · ${epName}` : ''

  /* 画面单击的唯一处理：长按倍速松手后的 click 吞掉；清屏时只退出清屏、不切换播放；
     其余情况切换播放/暂停。ArtPlayer 内置 click 已在 ArtStage 捕获层截断。 */
  const handleSurfaceClick = useCallback(() => {
    if (longFired.current) {
      longFired.current = false
      return
    }
    togglePlay()
  }, [togglePlay])

  /** 弹幕设置完整控件：弹幕设置面板与「播放设置」各渲染一份，共用同一份 dmSet 状态。
     竖屏铺满时弹幕按钮被隐藏，仍可在播放设置里调整弹幕配置。 */
  const renderDmSettings = () => (
    <>
      <div className={css.dmSwitchRow}>
        <span>显示弹幕</span>
        <button
          className={`${css.dmSw} ${dmSet.on ? css.dmSwOn : ''}`}
          onClick={toggleDm}
          aria-pressed={dmSet.on}
          aria-label="显示弹幕"
        >
          <i />
        </button>
      </div>
      <div className={css.dmSwitchRow}>
        <span>合并重复</span>
        <button
          className={`${css.dmSw} ${dmSet.merge ? css.dmSwOn : ''}`}
          onClick={() => patchDmSet({ merge: !dmSet.merge })}
          aria-pressed={dmSet.merge}
          aria-label="合并重复弹幕"
        >
          <i />
        </button>
      </div>
      <label className={css.dmSlider}>
        <span>
          不透明度<em>{dmSet.opacity}%</em>
        </span>
        <input
          type="range"
          min={20}
          max={100}
          step={5}
          value={dmSet.opacity}
          style={{
            '--p': `${Math.round(((dmSet.opacity - 20) / 80) * 100)}%`,
          } as CSSProperties}
          onChange={(e) => patchDmSet({ opacity: Number(e.target.value) })}
          onPointerDown={(e) => e.stopPropagation()}
        />
      </label>

      <label className={css.dmSlider}>
        <span>
          字号<em>{dmSet.size}</em>
        </span>
        <input
          type="range"
          min={20}
          max={50}
          step={1}
          value={dmSet.size}
          style={{
            '--p': `${Math.round(((dmSet.size - 20) / 30) * 100)}%`,
          } as CSSProperties}
          onChange={(e) => patchDmSet({ size: Number(e.target.value) })}
          onPointerDown={(e) => e.stopPropagation()}
        />
      </label>

      <label className={css.dmSlider}>
        <span>
          速度<em>{dmSet.speed.toFixed(1)}×</em>
        </span>
        <input
          type="range"
          min={0.5}
          max={2}
          step={0.1}
          value={dmSet.speed}
          style={{
            '--p': `${Math.round(((dmSet.speed - 0.5) / 1.5) * 100)}%`,
          } as CSSProperties}
          onChange={(e) => patchDmSet({ speed: Number(e.target.value) })}
          onPointerDown={(e) => e.stopPropagation()}
        />
      </label>

      <label className={css.dmSlider}>
        <span>
          显示区域<em>{dmAreaLabel(dmSet.area)}</em>
        </span>
        <input
          type="range"
          min={0.25}
          max={1}
          step={0.25}
          value={dmSet.area}
          style={{
            '--p': `${Math.round(((dmSet.area - 0.25) / 0.75) * 100)}%`,
          } as CSSProperties}
          onChange={(e) => patchDmSet({ area: Number(e.target.value) })}
          onPointerDown={(e) => e.stopPropagation()}
        />
      </label>

      <label className={css.dmSlider}>
        <span>
          行数上限
          <em>{dmSet.lanes >= 12 ? '不限' : `${dmSet.lanes} 行`}</em>
        </span>
        <input
          type="range"
          min={3}
          max={12}
          step={1}
          value={dmSet.lanes}
          style={{
            '--p': `${Math.round(((dmSet.lanes - 3) / 9) * 100)}%`,
          } as CSSProperties}
          onChange={(e) => patchDmSet({ lanes: Number(e.target.value) })}
          onPointerDown={(e) => e.stopPropagation()}
        />
      </label>

      <label className={css.dmBlockRow}>
        <span>屏蔽词</span>
        <input
          className={css.dmBlock}
          value={dmSet.block}
          placeholder="广告, 剧透"
          onChange={(e) => patchDmSet({ block: e.target.value })}
          onKeyDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        />
      </label>

      <div className={css.dmMenuHint}>
        这一集 {dm.length} 条{dmView.length !== dm.length ? ` · 过滤后 ${dmView.length} 条` : ''}
      </div>
    </>
  )

  return (
    <div
      className={`${css.root} ${controlsOn ? '' : css.hideCursor} ${frameFill ? css.frameFill : ''} ${uiImmersive || floating ? css.rootPortrait : ''} ${uiCompact || floating ? css.rootCompact : ''} ${floating ? css.rootInAppMini : ''} ${desktopRuntime ? css.rootDesktop : ''}`}
      style={{ '--panelAlpha': (1 - panelTransparency / 100).toFixed(2) } as CSSProperties}
      onMouseMove={pokeControls}
      onMouseLeave={() => playing && setControlsOn(false)}
    >
      {/* 左：播放卡片（画面 + HUD） */}
      <div className={css.playerCard} onWheel={onWheel}>
      {/* 画面层：视频按 contain 居中，两侧/上下黑边 */}
      <div
        className={css.stage}
        onClick={(e) => {
          /* 画面 <video> 的点击由 ArtStage 捕获接管；这里只兜底 host 外的覆盖层。
             按钮/输入框各自处理，冒泡到舞台时不再二次切换播放。 */
          if ((e.target as HTMLElement).closest('button,a,input,textarea,[data-no-stage-click]')) return
          handleSurfaceClick()
        }}
        onDoubleClick={floating ? expandFromFloating : uiCompact ? exitCompact : toggleFullscreen}
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={onStagePointerUp}
        onPointerCancel={onStagePointerUp}
        onPointerLeave={onStagePointerUp}
      >
        {src && ep && (
          <ArtStage
            url={src}
            rate={rate}
            onMutedChange={setMuted}
            onReady={(a) => {
              artRef.current = a
            }}
            onMeta={handleMeta}
            onTime={handleTime}
            onPlay={() => {
              setPlaying(true)
              setBuffering(false)
              /* 调试用：本集准备完成 → 首次真正起播的耗时 */
              if (prepStartRef.current && !startupRef.current) {
                startupRef.current = Date.now() - prepStartRef.current
              }
            }}
            onPause={() => setPlaying(false)}
            onLoadingChange={setBuffering}
            onEnded={handleEnded}
            onError={() => {
              setBuffering(false)
              // 流式解码/网络失败：本集自动回退整集下载重封装链路（只回退一次）
              if (legacyEp !== ep.id) {
                setErrMsg('流式播放异常，正在切换兼容模式…')
                setLegacyEp(ep.id)
              }
            }}
            onSurfaceClick={handleSurfaceClick}
          />
        )}

        {/* 弹幕层：在画面内核之上、HUD 之下，不拦鼠标 */}
        {dmSet.on && phase === 'ready' && dmView.length > 0 && (
          <DanmakuLayer
            items={dmView}
            getTime={getVideoTime}
            videoW={vidSize.w}
            videoH={vidSize.h}
            opacity={dmSet.opacity}
            size={dmSet.size}
            speed={dmSet.speed}
            areaRatio={dmSet.area}
            laneCap={dmSet.lanes}
          />
        )}

        {/* 调试浮层：开发选项开启时显示播放与加载详情 */}
        {dbg && (() => {
          const v = artRef.current?.video as HTMLVideoElement | undefined
          const q = v?.getVideoPlaybackQuality?.()
          const rs = ['—', 'HAVE_METADATA', 'HAVE_CURRENT_DATA', 'HAVE_FUTURE_DATA', 'HAVE_ENOUGH_DATA'][v?.readyState ?? 0] || '—'
          const ns = ['EMPTY', 'IDLE', 'LOADING', 'NO_SOURCE'][v?.networkState ?? 0] || '—'
          let segs = 0
          let end = 0
          try {
            segs = v?.buffered.length ?? 0
            end = segs ? v!.buffered.end(segs - 1) : 0
          } catch {
            segs = 0
          }
          const pct = duration > 0 ? Math.min(100, (end / duration) * 100) : 0
          const level = loadDebugLevel()
          const medium = level !== 'simple'
          const full = level === 'full'
          const rows: Array<[string, string]> = [
            ['状态', `${phase} · prep ${Math.round(prep * 100)}%`],
            ['清晰度', `${quality} · ${rate}× · ${playing ? '播放中' : '暂停'}`],
            ['时间', `${fmtClock(current)} / ${fmtClock(duration)}`],
            ['缓冲', `${pct.toFixed(1)}% · ${segs} 段`],
            ['就绪', `${rs} · ${ns}`],
            ['源', src ? `${src.slice(-52)}` : '—'],
          ]
          if (medium) {
            rows.push(
              ['剧集', `${idx + 1}/${eps.length} · ${ep?.id ?? '—'}`],
              ['分辨率', vidSize.w ? `${vidSize.w}×${vidSize.h}` : '—'],
              ['帧率', `${dbgSampleRef.current.fps.toFixed(1)} fps · 掉帧 ${q ? `${q.droppedVideoFrames}/${q.totalVideoFrames}` : '—'}`],
              ['起播', `${startupRef.current ? `${startupRef.current} ms` : '—'} · 拼址 ${loadMs} ms`],
              ['链路', legacyEp === ep?.id ? '/stream 兼容链路' : '/vstream 流式'],
              ['遮罩', `${prepMaskOn ? '显示' : '隐藏'} · 缓冲 ${buffering ? 1 : 0} · 拖动 ${seeking !== null ? 1 : 0}`],
            )
          }
          if (full) {
            const wd = warmDebug()
            const prevEp = eps[idx - 1]
            const nextEp = eps[idx + 1]
            const prevKey = prevEp ? `${prevEp.id}|${quality}` : ''
            const nextKey = nextEp ? `${nextEp.id}|${quality}` : ''
            const wLast = wd.last
            const ahead = Math.max(0, end - (v?.currentTime ?? current))
            let bStart = 0
            try {
              bStart = segs ? v!.buffered.start(0) : 0
            } catch {
              /* buffered 区间在 seek 瞬间可能失效 */
            }
            rows.push(
              ['预热', `${wd.size} 条 · 上${prevKey && wd.keys.includes(prevKey) ? '✓' : '×'} 下${nextKey && wd.keys.includes(nextKey) ? '✓' : '×'} · 最近 ${wLast ? `${wLast.ok ? '成功' : '失败'} ${wLast.ms}ms/${Math.round((Date.now() - wLast.at) / 1000)}s前` : '—'}`],
              ['前瞻', `${ahead.toFixed(1)}s · 区间 ${bStart.toFixed(1)}~${end.toFixed(1)}s`],
              ['video', `${v?.paused ? '暂停' : '播放'} · seek ${v?.seeking ? 1 : 0} · 音量 ${v ? v.volume.toFixed(1) : '—'}${v?.muted ? ' 静音' : ''} · src${v?.currentSrc === src ? '一致' : '不一致'}`],
              ['窗口', `沉浸 ${uiImmersive ? 1 : 0} · 小窗 ${compact ? 1 : 0} · 铺满 ${frameFill ? 1 : 0} · 弹幕 ${dmSet.on ? dm.length : 0} 条`],
              ['内核', dbgFx.core],
              ['同步', dbgFx.sync],
            )
          }
          return (
            <div className={css.dbg} data-tick={dbgTick}>
              <div className={css.dbgHead}>调试 · {level === 'simple' ? '简单' : level === 'medium' ? '中等' : '详细'}</div>
              {rows.map(([k, val]) => (
                <div className={css.dbgRow} key={k}>
                  <span>{k}</span>
                  <b>{val}</b>
                </div>
              ))}
              {errMsg && <div className={css.dbgErr}>{errMsg}</div>}
            </div>
          )
        })()}

        {/* 长按倍速提示 */}
        {boosting && (
          <div className={css.boostHud}>
            <svg viewBox="0 0 24 24" width="18" height="18">
              <path d="M5 5l8 7-8 7zM14 5l8 7-8 7z" fill="currentColor" />
            </svg>
            {boostMul}× 快进中
          </div>
        )}

        {/* 准备中 */}
        {phase === 'preparing' && prepMaskOn && (
          <div className={css.center}>
            <div className={css.spinner} />
            <div className={css.centerTitle}>正在准备{epLabel ? ` ${epLabel}` : ''}</div>
            <div className={css.prepBar}>
              <div className={css.prepFill} style={{ width: `${Math.round(prep * 100)}%` }} />
            </div>
            <div className={css.centerSub}>
              {errMsg || `解密加载中 ${Math.round(prep * 100)}%`}
            </div>
          </div>
        )}

        {/* 失败 */}
        {phase === 'error' && (
          <div className={css.center}>
            <div className={css.centerTitle}>播放失败</div>
            <div className={css.centerSub}>{errMsg || metaErr || '这一集暂时无法播放'}</div>
            <div className={css.centerBtns}>
              <button className={css.primaryBtn} onClick={retry}>
                重试
              </button>
              <button className={css.ghostBtn} onClick={exitPlayer}>
                返回详情
              </button>
            </div>
          </div>
        )}

        {/* 元数据加载失败（连选集都没有） */}
        {phase === 'meta' && metaErr && (
          <div className={css.center}>
            <div className={css.centerTitle}>剧集信息加载失败</div>
            <div className={css.centerSub}>{metaErr}</div>
            <div className={css.centerBtns}>
              <button className={css.primaryBtn} onClick={exitPlayer}>
                返回详情
              </button>
            </div>
          </div>
        )}

        {/* 暂停大按钮：切集/缓冲时由 loading 提示，避免播放键和转圈重叠 */}
        {phase === 'ready' && !playing && !buffering && (
          <button className={css.bigPlay} onClick={togglePlay} aria-label="播放">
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
      </div>

      {/* 顶部栏 */}
      <div className={`${css.top} ${controlsOn ? '' : css.fadeOut}`}>
        <div className={css.topScrim} />
        <div
          className={css.topRow}
          onPointerDown={onTopDragDown}
          onPointerMove={onTopDragMove}
          onPointerUp={onTopDragEnd}
          onPointerCancel={() => {
            topDragRef.current = false
            titlebarInvoke('drag_end')
          }}
        >
          <button className={css.iconBtn} onClick={exitPlayer} aria-label="返回">
            <svg viewBox="0 0 24 24" width="20" height="20">
              <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.2"
                strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <div className={css.titles}>
            <div className={css.dramaName}>{title}</div>
            <div className={css.epName}>{epLabel}{epSuffix}</div>
          </div>

          {/* 右上 HUD：静音时的开启声音入口 / 置顶 / 摸鱼（仅桌面端），小窗模式居最右 */}
          <div className={css.topActions} onPointerDown={(e) => e.stopPropagation()}>
            {muted && (
              <button
                type="button"
                className={css.muteBtn}
                onClick={unmute}
                aria-label="开启声音"
                title="当前静音起播，点击取消静音"
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M11 5 6 9H2v6h4l5 4V5z" />
                  <path d="M22 9l-6 6" />
                  <path d="M16 9l6 6" />
                </svg>
                <span>开启声音</span>
              </button>
            )}
            {desktopRuntime && (
              <button
                type="button"
                className={`${css.topIcon} ${mainTop ? css.topIconOn : ''}`}
                aria-pressed={mainTop}
                aria-label={mainTop ? '取消窗口置顶' : '窗口置顶'}
                title={mainTop ? '取消窗口置顶' : '窗口置顶'}
                onClick={() => setMainAlwaysOnTop(!mainTop)}
              >
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 17v5" />
                  <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
                </svg>
              </button>
            )}
            {desktopRuntime && (
              <button
                type="button"
                className={`${css.topIcon} ${moyu ? css.topIconOn : ''}`}
                aria-pressed={moyu}
                aria-label={moyu ? '退出摸鱼模式' : '摸鱼模式'}
                title={moyu ? '退出摸鱼模式' : '摸鱼模式'}
                onClick={() => toggleMoyu()}
              >
                <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2.9 12S6.5 6.7 12 6.7 21.1 12 21.1 12 17.5 17.3 12 17.3 2.9 12 2.9 12Z" />
                  <circle cx="12" cy="12" r="2.6" />
                  {moyu ? <path d="M4.4 4.4 19.6 19.6" /> : null}
                </svg>
              </button>
            )}
            <button
              type="button"
              className={`${css.topIcon} ${uiCompact ? css.topIconOn : ''}`}
              onClick={toggleCompact}
              aria-pressed={uiCompact}
              aria-label="小窗模式"
              title="小窗模式（置顶迷你播放）"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3.5" y="5.5" width="17" height="13" rx="2.2" />
                <rect x="11" y="11" width="7.5" height="5.5" rx="1.2" fill="currentColor" stroke="none" />
              </svg>
            </button>
            <button
              type="button"
              className={`${css.topIcon} ${css.compactOnly}`}
              onClick={floating ? expandFromFloating : exitCompact}
              aria-label="还原大窗"
              title="还原大窗（双击画面也可退出小窗）"
            >
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 4h6v6" />
                <path d="M20 4l-8 8" />
                <path d="M10 20H4v-6" />
                <path d="M4 20l8-8" />
              </svg>
            </button>
            <button
              type="button"
              className={`${css.topIcon} ${css.compactOnly}`}
              onClick={floating ? endFloating : exitPlayer}
              aria-label="关闭小窗"
              title={floating ? '关闭小窗并结束播放' : '关闭并返回详情'}
            >
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* 底部信息 + 控件 */}
      <div className={`${css.bottom} ${controlsOn ? '' : css.fadeOut}`}>
        <div className={css.bottomScrim} />
        <div className={css.info}>
          {/* 左下 HUD：热度 / 剧名 / 标签 / 热评（结构对齐旧客户端，位置后续再调） */}
          <div className={css.hudLeft}>
            {typeof detail?.heat === 'number' && detail.heat > 0 && (
              <button
                type="button"
                className={css.hudHeat}
                onClick={() => openHudTab('eps')}
                disabled={frameFill}
                aria-label={frameFill ? '热播榜热度' : '查看选集'}
              >
                <svg className={css.hudHeatIc} viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M7 4h10v2h3v3a4 4 0 0 1-4 4h-.4A5 5 0 0 1 13 15.9V18h3v2H8v-2h3v-2.1A5 5 0 0 1 8.4 13H8a4 4 0 0 1-4-4V6h3V4Zm0 4H6v1a2 2 0 0 0 1 1.7V8Zm10 0v2.7A2 2 0 0 0 18 9V8h-1Z" fill="currentColor" />
                </svg>
                <span>热播榜 · {fmtHud(detail.heat)}热度</span>
                {!frameFill && (
                  <svg className={css.hudHeatArrow} viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m9 5.5 6.5 6.5L9 18.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            )}

            <div className={css.hudTitleRow}>
              <HudBadge badge={hudBadge} className={css.hudBadge} />
              <button
                type="button"
                className={css.hudTitle}
                onClick={() => openHudTab('intro')}
                disabled={frameFill}
                aria-label={frameFill ? '剧名' : '查看简介'}
              >
                {title}
              </button>
            </div>

            {hudTags.length > 0 && (
              <div className={css.hudMeta}>
                {hudTags.map((t) => (
                  <span key={t} className={css.hudTag}>
                    {t}
                  </span>
                ))}
              </div>
            )}

            {/* 固定热评槽位：切集加载/无热评时也保留高度，避免底部信息整体上下抖动 */}
            <div className={css.hudHotSlot}>
              {hotCmt && (
                <button
                  type="button"
                  className={css.hudHot}
                  onClick={() => openHudTab('comments')}
                  disabled={frameFill}
                  aria-label={frameFill ? '热评' : '查看评论'}
                >
                  <span className={css.hudHotFlame} aria-hidden="true">
                    <svg viewBox="0 0 24 24">
                      <path d="M12.7 2.2c.4 2.8-1 4.4-2.4 5.9-.9 1-1.8 2-2.1 3.3-.5-.3-.9-.8-1.1-1.4C5.6 11.5 4.8 13 4.8 15c0 3.6 3 6.3 7.2 6.3s7.2-2.7 7.2-6.5c0-4.7-3.4-7.4-5.1-12.6-.2-.5-.9-.5-1.4 0Zm-.6 16.9c-1.7 0-2.9-1.1-2.9-2.7 0-1.3.8-2.2 1.7-3.1.5-.5 1-1 1.3-1.7.2 1 .8 1.6 1.4 2.3.8.9 1.4 1.7 1.4 2.8 0 1.4-1.2 2.4-2.9 2.4Z" />
                    </svg>
                  </span>
                  <span className={css.hudHotText}>
                    <EmojiText text={hotCmt.text} />
                  </span>
                  <span className={css.hudHotLike}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 20.8c-.4 0-.8-.1-1.1-.4C6.3 16.7 3.2 13.7 3.2 10.2A5.3 5.3 0 0 1 12 6.3a5.3 5.3 0 0 1 8.8 3.9c0 3.5-3.1 6.5-7.7 10.2-.3.3-.7.4-1.1.4z" />
                    </svg>
                    {fmtHud(hotCmt.likes)}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* 右下 HUD 互动按钮：作为 .info 的 flex item 贴播放卡右缘，
              抽屉展开、播放卡收窄时自然跟着视频边缘左移，不隐藏。
              仅在向上弹出的浮层（画质/倍速/弹幕/播放设置）打开时淡出，避免与面板重叠。 */}
          <div
            className={`${css.hudSide} ${
              controlsOn &&
              !showQuality &&
              !showRate &&
              !showDmSet &&
              !showPlaySet
                ? ''
                : css.fadeOut
            }`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className={`${css.hudBtn} ${favOn ? css.hudOn : ''}`}
              onClick={() => void toggleFav()}
              aria-label="收藏"
              aria-pressed={favOn}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 3.9c.3 0 .5.2.7.5l2.2 4.6 5 .8c.7.1 1 .9.5 1.4l-3.6 3.6.9 5c.1.7-.6 1.2-1.2.9L12 18.3l-4.5 2.4c-.6.3-1.3-.2-1.2-.9l.9-5-3.6-3.6c-.5-.5-.2-1.3.5-1.4l5-.8 2.2-4.6c.2-.3.4-.5.7-.5z" />
              </svg>
              <em>{fmtHud(detail?.follow_count)}</em>
            </button>

            {!frameFill && (
              <button
                type="button"
                className={`${css.hudBtn} ${showEps && sideTab === 'comments' ? css.hudOn : ''}`}
                onClick={() => openHudTab('comments')}
                aria-label="评论"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fillRule="evenodd"
                    clipRule="evenodd"
                    d="M12 4.4a7.9 7.9 0 0 1 0 15.8 8.3 8.3 0 0 1-2.6-.4l-3.6.9a.7.7 0 0 1-.9-.9l.9-3.4A7.9 7.9 0 0 1 12 4.4zm-3.65 7.35a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3zm3.65 0a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3zm3.65 0a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3z"
                  />
                </svg>
                <em>{fmtHud(hudCmt)}</em>
              </button>
            )}

            <button
              type="button"
              className={`${css.hudBtn} ${liked ? css.hudOn : ''}`}
              onClick={toggleLike}
              aria-label="点赞"
              aria-pressed={liked}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 20.8c-.4 0-.8-.1-1.1-.4C6.3 16.7 3.2 13.7 3.2 10.2A5.3 5.3 0 0 1 12 6.3a5.3 5.3 0 0 1 8.8 3.9c0 3.5-3.1 6.5-7.7 10.2-.3.3-.7.4-1.1.4z" />
              </svg>
              <em>{fmtHud((likeBase || 0) + (liked ? 1 : 0))}</em>
            </button>

            {!frameFill && (
              <button
                type="button"
                className={`${css.hudBtn} ${showEps && sideTab === 'eps' ? css.hudOn : ''}`}
                onClick={() => {
                  openHudTab('eps')
                  focusCurrentEp()
                }}
                aria-label="选集"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="3.8" y="5.2" width="2.8" height="2.8" rx="0.8" />
                  <rect x="9.2" y="5.85" width="11.2" height="1.5" rx="0.75" />
                  <rect x="3.8" y="10.6" width="2.8" height="2.8" rx="0.8" />
                  <rect x="9.2" y="11.25" width="11.2" height="1.5" rx="0.75" />
                  <rect x="3.8" y="16" width="2.8" height="2.8" rx="0.8" />
                  <rect x="9.2" y="16.65" width="11.2" height="1.5" rx="0.75" />
                </svg>
                <em>选集</em>
              </button>
            )}
          </div>
        </div>

        <div className={css.controls}>
          <div className={css.scrubFull}>
            <div className={css.track} onPointerDown={onScrub}>
              <DmHeatmap items={dm} duration={duration} ratio={progressRatio} />
              <div className={css.trackBuffered} style={{ width: `${buffered * 100}%` }} />
              <div className={css.trackFill} style={{ width: `${progressRatio * 100}%` }} />
              <div className={css.trackKnob} style={{ left: `clamp(6px, ${progressRatio * 100}%, calc(100% - 6px))` }} />
            </div>
          </div>

          <div className={css.btnRow}>
            <div className={css.btnLeft}>
              <button
                className={css.ctrlBtn}
                onClick={() => goEp(idx - 1)}
                disabled={idx <= 0}
                aria-label="上一集"
              >
                <svg viewBox="0 0 24 24" width="20" height="20">
                  <path d="M7 6v12M18 6v12l-9-6z" fill="currentColor" stroke="currentColor"
                    strokeWidth="1.6" strokeLinejoin="round" />
                </svg>
              </button>
              <button className={css.playBtn} onClick={togglePlay} aria-label={playing ? '暂停' : '播放'}>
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
              <button
                className={css.ctrlBtn}
                onClick={() => goEp(idx + 1)}
                disabled={idx >= eps.length - 1}
                aria-label="下一集"
              >
                <svg viewBox="0 0 24 24" width="20" height="20">
                  <path d="M17 6v12M6 6v12l9-6z" fill="currentColor" stroke="currentColor"
                    strokeWidth="1.6" strokeLinejoin="round" />
                </svg>
              </button>

              <span className={`${css.timeCode}`}>
                {fmtClock(seekLabel)}<i>/</i>{fmtClock(duration)}
              </span>

              {/* 发弹幕：输入框常驻在左侧，回车发送；笑脸打开字节表情面板；画面铺满为纯观看态，不提供输入 */}
              {!frameFill && (
              <div className={`${css.dmField}`} ref={dmFieldRef} onPointerDown={(e) => e.stopPropagation()}>
                <svg className={css.dmFieldIcon} viewBox="0 0 24 24" width="15" height="15">
                  <path
                    d="M4 5.5h16v10H9.5L5.5 19v-3.5H4z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                  />
                </svg>
                <input
                  ref={dmInputRef}
                  className={css.dmInput}
                  value={dmText}
                  maxLength={60}
                  placeholder={dmTip || '发条弹幕…'}
                  onChange={(e) => setDmText(e.target.value)}
                  onFocus={() => {
                    setDmFocus(true)
                    pokeControls()
                  }}
                  onBlur={() => setDmFocus(false)}
                  onKeyDown={(e) => {
                    e.stopPropagation()
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void submitDm()
                    } else if (e.key === 'Escape') {
                      setShowDmEmoji(false)
                      e.currentTarget.blur()
                    }
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                />
                <button
                  type="button"
                  className={`${css.dmEmojiBtn} ${showDmEmoji ? css.dmEmojiBtnOn : ''}`}
                  aria-label="插入表情"
                  aria-pressed={showDmEmoji}
                  onClick={() => {
                    setShowDmEmoji((v) => !v)
                    pokeControls()
                  }}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="12" cy="12" r="8.6" />
                    <path d="M8.5 13.6c.9 1.5 2 2.3 3.5 2.3s2.6-.8 3.5-2.3" />
                    <path d="M9.3 9.7h.01M14.7 9.7h.01" />
                  </svg>
                </button>
                <button
                  className={css.dmSend}
                  disabled={!dmText.trim() || dmSending}
                  onClick={() => void submitDm()}
                >
                  {dmSending ? '…' : '发送'}
                </button>

                {showDmEmoji && (
                  <div className={css.dmEmojiPop}>
                    <div className={css.dmEmojiGrid}>
                      {Object.keys(emojiPics).length === 0 && (
                        <div className={css.dmEmojiEmpty}>表情加载中…</div>
                      )}
                      {Object.keys(emojiPics).map((name) => (
                        <button
                          key={name}
                          type="button"
                          className={css.dmEmojiItem}
                          title={name}
                          aria-label={name}
                          onClick={() => insertDmEmoji(name)}
                        >
                          <img src={emojiPics[name]} alt={name} draggable={false} />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {!showDmEmoji && /\[[^\[\]]{1,10}\]/.test(dmText) && (
                  <div className={css.dmEmPreview}>
                    <EmojiText text={dmText} />
                  </div>
                )}
              </div>
              )}

              <div className={`${css.menuWrap}`}>
                <button
                  className={`${css.textBtn} ${showDmSet ? css.textBtnOn : ''}`}
                  onClick={() => {
                    setShowDmSet((v) => !v)
                    setShowQuality(false)
                    setShowRate(false)
                    pokeControls()
                  }}
                  aria-pressed={showDmSet}
                  title="弹幕设置"
                >
                  弹幕{dmSet.on ? (dmView.length ? ` ${dmView.length}` : '') : ' 关'}
                </button>
                {showDmSet && (
                  <div className={css.dmMenu}>
                    <div className={css.dmMenuHead}>
                      <span className={css.dmMenuTitle}>弹幕设置</span>
                      <button
                        className={css.dmReset}
                        onClick={() => {
                          setDmSet(DM_DEFAULT)
                          localStorage.setItem('hongguo.dmSet', JSON.stringify(DM_DEFAULT))
                        }}
                      >
                        重置
                      </button>
                    </div>

                    {renderDmSettings()}
                  </div>
                )}
              </div>

            </div>

            <div className={css.btnRight}>
              <div className={`${css.menuWrap}`}>
                <button
                  className={`${css.textBtn} ${showRate ? css.textBtnOn : ''}`}
                  onClick={() => {
                    setShowRate((v) => !v)
                    setShowQuality(false)
                    setShowEps(false)
                    pokeControls()
                  }}
                >
                  {rate}×
                </button>
                {showRate && (
                  <div className={css.qualityMenu}>
                    {PLAY_RATES.map((r) => (
                      <button
                        key={r}
                        className={`${css.qualityItem} ${r === rate ? css.qualityOn : ''}`}
                        onClick={() => changeRate(r)}
                      >
                        {r}×
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className={`${css.menuWrap}`}>
                <button
                  className={`${css.textBtn} ${showQuality ? css.textBtnOn : ''}`}
                  onClick={() => {
                    setShowQuality((v) => !v)
                    setShowRate(false)
                    setShowEps(false)
                    pokeControls()
                  }}
                  title="切换后需重新准备本集"
                >
                  {quality}
                </button>
                {showQuality && (
                  <div className={css.qualityMenu}>
                    {QUALITIES.map((q) => (
                      <button
                        key={q}
                        className={`${css.qualityItem} ${q === quality ? css.qualityOn : ''}`}
                        onClick={() => changeQuality(q)}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                className={`${css.textBtn} ${frameFill ? css.textBtnOn : ''}`}
                onClick={() => {
                  // 先收抽屉再进铺满，避免抽屉被带进纯观看态
                  if (!frameFill) setShowEps(false)
                  setFrameFill(!frameFill)
                  pokeControls()
                }}
                aria-pressed={frameFill}
                title={frameFill ? '退出画面铺满（恢复四周留白与圆角）' : '画面铺满（去掉四周留白与圆角）'}
              >
                画面铺满
              </button>

              <div className={css.menuWrap}>
                <button
                  className={`${css.textBtn} ${showPlaySet ? css.textBtnOn : ''}`}
                  onClick={() => {
                    setShowPlaySet((v) => !v)
                    setShowQuality(false)
                    setShowRate(false)
                    setShowDmSet(false)
                    pokeControls()
                  }}
                  aria-pressed={showPlaySet}
                  title="播放设置"
                >
                  设置
                </button>
                {showPlaySet && (
                  <div className={`${css.dmMenu} ${css.psMenu}`}>
                    <div className={css.dmMenuHead}>
                      <span className={css.dmMenuTitle}>播放设置</span>
                      <button className={css.dmReset} onClick={resetPlaySet}>重置</button>
                    </div>

                    <div className={css.psGroup}>播放控制</div>

                    <div className={css.dmSwitchRow}>
                      <span>自动连播</span>
                      <button
                        className={`${css.dmSw} ${autoNext ? css.dmSwOn : ''}`}
                        onClick={toggleAutoNext}
                        aria-pressed={autoNext}
                        aria-label="自动连播"
                      >
                        <i />
                      </button>
                    </div>
                    <div className={`${css.dmMenuHint} ${css.psHint}`}>
                      播完本集自动接下一集；最后一集播完停住，不会自动跳下一部。
                    </div>

                    <label className={css.dmSlider}>
                      <span>倍速<em>{rate.toFixed(2).replace(/\.?0+$/, '')}×</em></span>
                      <input
                        type="range" min={0.5} max={4} step={0.25} value={rate}
                        style={{ '--p': `${((rate - 0.5) / 3.5) * 100}%` } as CSSProperties}
                        onChange={(e) => changeRate(Number(e.target.value))}
                        onPointerDown={(e) => e.stopPropagation()}
                      />
                    </label>

                    <div className={`${css.dmSlider} ${css.psChipsRow}`}>
                      <span>清晰度<em>{quality}</em></span>
                      <div className={css.psChips}>
                        {QUALITIES.map((q) => (
                          <button
                            key={q}
                            className={`${css.psChip} ${q === quality ? css.psChipOn : ''}`}
                            onClick={() => changeQuality(q)}
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className={css.dmSlider}>
                      <span>控件隐藏<em>{hudHide === 0 ? '常显' : `${hudHide} 秒`}</em></span>
                      <input
                        type="range" min={0} max={10} step={1} value={hudHide}
                        style={{ '--p': `${(hudHide / 10) * 100}%` } as CSSProperties}
                        onChange={(e) => patchHudHide(Number(e.target.value))}
                        onPointerDown={(e) => e.stopPropagation()}
                      />
                    </label>

                    <label className={css.dmSlider}>
                      <span>面板透明度<em>{panelTransparency}%</em></span>
                      <input
                        type="range" min={0} max={100} step={5} value={panelTransparency}
                        style={{ '--p': `${panelTransparency}%` } as CSSProperties}
                        onChange={(e) => patchPanelTransparency(Number(e.target.value))}
                        onPointerDown={(e) => e.stopPropagation()}
                      />
                    </label>
                    <div className={css.dmMenuHint}>作用于播放设置 / 弹幕设置 / 倍速 / 清晰度等浮层面板</div>

                    <div className={css.dmSwitchRow}>
                      <span>长按画面倍速</span>
                      <button
                        className={`${css.dmSw} ${boostOn ? css.dmSwOn : ''}`}
                        onClick={() => patchBoostOn(!boostOn)}
                        aria-pressed={boostOn}
                        aria-label="长按画面倍速"
                      >
                        <i />
                      </button>
                    </div>
                    {boostOn && (
                      <label className={css.dmSlider}>
                        <span>长按速度<em>{boostMul.toFixed(1)}×</em></span>
                        <input
                          type="range" min={2} max={4} step={0.5} value={boostMul}
                          style={{ '--p': `${((boostMul - 2) / 2) * 100}%` } as CSSProperties}
                          onChange={(e) => patchBoostMul(Number(e.target.value))}
                          onPointerDown={(e) => e.stopPropagation()}
                        />
                      </label>
                    )}

                    <div className={css.psGroup}>弹幕设置</div>
                    {renderDmSettings()}

                    <div className={css.psGroup}>默认（下次打开剧集生效）</div>

                    <label className={css.dmSlider}>
                      <span>默认倍速<em>{defRate.toFixed(2).replace(/\.?0+$/, '')}×</em></span>
                      <input
                        type="range" min={0.5} max={4} step={0.25} value={defRate}
                        style={{ '--p': `${((defRate - 0.5) / 3.5) * 100}%` } as CSSProperties}
                        onChange={(e) => patchDefRate(Number(e.target.value))}
                        onPointerDown={(e) => e.stopPropagation()}
                      />
                    </label>

                    <div className={`${css.dmSlider} ${css.psChipsRow}`}>
                      <span>默认清晰度<em>{defQuality}</em></span>
                      <div className={css.psChips}>
                        {QUALITIES.map((q) => (
                          <button
                            key={q}
                            className={`${css.psChip} ${q === defQuality ? css.psChipOn : ''}`}
                            onClick={() => patchDefQuality(q)}
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className={css.dmMenuHint}>倍速与清晰度切换立即生效；默认项仅对新打开的剧集生效。</div>

                    <div className={css.psGroup}>开发</div>

                    <div className={css.dmSwitchRow}>
                      <span>显示参考线</span>
                      <button
                        className={`${css.dmSw} ${guides ? css.dmSwOn : ''}`}
                        onClick={() => patchGuides(!guides)}
                        aria-pressed={guides}
                        aria-label="显示布局参考线"
                      >
                        <i />
                      </button>
                    </div>

                    <div className={css.dmSwitchRow}>
                      <span>开启调试</span>
                      <button
                        className={`${css.dmSw} ${dbg ? css.dmSwOn : ''}`}
                        onClick={() => patchDebug(!dbg)}
                        aria-pressed={dbg}
                        aria-label="开启调试浮层"
                      >
                        <i />
                      </button>
                    </div>

                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      </div>
      {/* /播放卡片 */}

      {/* 右：抽屉式面板（默认打开，可关闭；关闭后播放卡自动铺满） */}
      <div className={`${css.sideDrawer} ${showEps ? css.sideDrawerOpen : ''}`}>
       <div className={css.sidePad}>
        <PlaySidePanel
          title={title}
          total={eps.length}
          eps={eps}
          idx={idx}
          detail={detail}
          seriesId={seriesId}
          episodeId={ep?.id}
          danmaku={dmView}
          current={current}
          onSeek={seekTo}
          onPick={goEp}
          onClose={() => setShowEps(false)}
          tab={sideTab}
          onTabChange={setSideTab}
          onEpisodeCount={setHudCmt}
        />
       </div>
      </div>
    </div>
  )
}
