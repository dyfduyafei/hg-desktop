import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  api,
  accountApi,
  streamUrl,
  QUALITIES,
  type DanmakuItem,
  type Episode,
  type PlayState,
  type Quality,
  type SeriesDetail,
} from '../api'
import { replaceNavigate, useRoute } from '../app/router'
import {
  fmtClock,
  loadAutoNext,
  loadBoostMul,
  loadBoostOn,
  loadDefQuality,
  loadDefRate,
  loadDrawerOpen,
  loadDebug,
  loadDuration,
  loadGuides,
  loadHudHide,
  loadPosition,
  notifyHistoryChanged,
  PLAY_RATES,
  saveAutoNext,
  saveBoostMul,
  saveBoostOn,
  saveDefQuality,
  saveDefRate,
  saveDrawerOpen,
  saveDebug,
  saveDuration,
  saveGuides,
  saveHudHide,
  savePosition,
} from '../app/playback'
import { ArtStage } from './ArtStage'
import { PlaySidePanel } from './PlaySidePanel'
import { DanmakuLayer } from './DanmakuLayer'
import { DmHeatmap } from './DmHeatmap'
import type Artplayer from 'artplayer'
import css from './PlayPage.module.css'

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
  cleanHide: boolean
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
  cleanHide: false,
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

export function PlayPage() {
  const route = useRoute()
  const seriesId = route.segments[1] ?? ''
  const routeNumber = Math.max(1, Number(route.segments[2]) || 1)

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
  const [boostOn, setBoostOn] = useState<boolean>(loadBoostOn)
  const [boostMul, setBoostMul] = useState<number>(loadBoostMul)
  const [drawerOpen, setDrawerOpen] = useState<boolean>(loadDrawerOpen)
  /* 开发选项：显示布局参考线 / 调试浮层 */
  const [guides, setGuides] = useState<boolean>(loadGuides)
  const [dbg, setDbg] = useState<boolean>(loadDebug)
  const [dbgTick, setDbgTick] = useState(0)
  const [loadMs, setLoadMs] = useState(0)
  const [boosting, setBoosting] = useState(false)
  const [showPlaySet, setShowPlaySet] = useState(false)
  const [phase, setPhase] = useState<Phase>('meta')
  const [prep, setPrep] = useState(0)
  const [errMsg, setErrMsg] = useState('')
  const [retryTick, setRetryTick] = useState(0)

  const [src, setSrc] = useState('')
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [duration, setDuration] = useState(0)
  /* 视频原始分辨率：弹幕只飞在真实画面里，不铺到左右黑边 */
  const [vidSize, setVidSize] = useState({ w: 720, h: 1280 })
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
  /* 清屏：只留画面与弹幕，控件全部让开 */
  const [clean, setClean] = useState(false)
  const [dmFocus, setDmFocus] = useState(false)
  const [dmText, setDmText] = useState('')
  const [dmSending, setDmSending] = useState(false)
  const [dmTip, setDmTip] = useState('')
  const [seeking, setSeeking] = useState<number | null>(null)
  const [buffered, setBuffered] = useState(0)

  /* 清屏时通知外壳：把左侧悬浮导航一并收起（沉浸态不留任何浮层） */
  useEffect(() => {
    const el = document.documentElement
    if (clean) el.dataset.hgClean = '1'
    else delete el.dataset.hgClean
    return () => {
      delete el.dataset.hgClean
    }
  }, [clean])

  /* 开发选项：调试浮层每 500ms 刷新一次数值 */
  useEffect(() => {
    if (!dbg) return
    const t = window.setInterval(() => setDbgTick((v) => v + 1), 500)
    return () => window.clearInterval(t)
  }, [dbg])

  /* 开发选项：开参考线时通知外壳把播放页的竖线画出来 */
  useEffect(() => {
    const el = document.documentElement
    if (guides) el.dataset.hgGuides = '1'
    else delete el.dataset.hgGuides
    return () => {
      delete el.dataset.hgGuides
    }
  }, [guides])

  const [showEps, setShowEps] = useState<boolean>(drawerOpen)
  const [showQuality, setShowQuality] = useState(false)
  const [showRate, setShowRate] = useState(false)
  const [controlsOn, setControlsOn] = useState(true)

  const artRef = useRef<Artplayer | null>(null)
  const hideTimer = useRef<number | undefined>(undefined)
  const seekAtRef = useRef(0)
  const currentRef = useRef(0)
  const durationRef = useRef(0)
  const lastSaveRef = useRef(0)
  const lastSyncRef = useRef(0)
  const ep = eps[idx]

  currentRef.current = current
  durationRef.current = duration

  /* ---------- 详情 + 选集 ---------- */
  useEffect(() => {
    let alive = true
    setDetail(null)
    setEps([])
    setMetaErr('')
    void (async () => {
      try {
        const [d, e] = await Promise.all([api.series(seriesId), api.episodes(seriesId)])
        if (!alive) return
        setDetail(d)
        setEps(e.items ?? [])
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
  useEffect(() => {
    return () => {
      flushRef.current()
      const e = epRef.current
      if (e && currentRef.current > 3 && durationRef.current > 0) {
        pushRef.current(e.id, currentRef.current, durationRef.current, e.number)
      }
      notifyHistoryChanged()
    }
  }, [])

  /* ---------- 准备 + 轮询 ---------- */
  useEffect(() => {
    if (!ep) return
    const epId = ep.id
    seekAtRef.current = loadPosition(epId)
    setSrc('')
    setCurrent(0)
    setDuration(loadDuration(epId))
    setBuffered(0)
    setErrMsg('')
    setPhase('preparing')
    setPrep(0)

    let alive = true
    let timer: number | undefined
    let tries = 0
    let netFails = 0
    const started = Date.now()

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

    /* 顺带预取下一集（内核幂等，已在准备也无妨） */
    const next = eps[idx + 1]
    void api.preparePlay(epId, quality, next?.id).catch(() => undefined)
    timer = window.setTimeout(tick, 400)

    return () => {
      alive = false
      if (timer) window.clearTimeout(timer)
    }
    // retryTick：手动重试时重跑；idx/quality 变化自然重跑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ep?.id, quality, retryTick])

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
        !showEps && !showQuality && !showRate && !showDmSet && !showPlaySet && !dmFocus
      ) {
        setControlsOn(false)
        setShowQuality(false)
        setShowRate(false)
      }
    }, hudHide * 1000)
  }, [showEps, showQuality, showRate, showDmSet, showPlaySet, dmFocus, hudHide])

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

  /* 返回：优先后退到进入播放前的页面（详情/历史），不再 push 一条新详情，
     直达/无历史可退时，用 replace 落到详情（同样不新增栈）。 */
  const exitPlayer = useCallback(() => {
    const fallback = `/series/${seriesId}`
    if (window.history.length <= 1) {
      replaceNavigate(fallback)
      return
    }
    let moved = false
    const onHash = () => {
      moved = true
    }
    window.addEventListener('hashchange', onHash, { once: true })
    window.history.back()
    window.setTimeout(() => {
      window.removeEventListener('hashchange', onHash)
      if (!moved && window.location.hash.startsWith('#/play')) {
        replaceNavigate(fallback)
      }
    }, 350)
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

  /* 滚轮/触摸板切集：纵向滚一格 = 换一集，420ms 内只认一次，避免触摸板连跳 */
  const wheelLockRef = useRef(0)
  const onWheel = useCallback(
    (e: React.WheelEvent) => {
      if (Math.abs(e.deltaY) < 6) return
      const now = Date.now()
      if (now - wheelLockRef.current < 420) return
      wheelLockRef.current = now
      stepEp(e.deltaY > 0 ? 1 : -1)
    },
    [stepEp],
  )

  /* 键盘：空格播放暂停，←/→ 快退快进，↑/↓ 切上下集，Esc 先收菜单再收抽屉 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showPlaySet) return setShowPlaySet(false)
        if (showDmSet) return setShowDmSet(false)
        if (showQuality) return setShowQuality(false)
        if (showRate) return setShowRate(false)
        if (showEps) return setShowEps(false)
        if (clean) return setClean(false)
        return
      }
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        stepEp(-1)
        return
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        stepEp(1)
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
  }, [togglePlay, seekTo, pokeControls, showEps, showQuality, showRate, showDmSet, showPlaySet, clean, stepEp])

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

  const handleMeta = (a: Artplayer) => {
    const d = a.duration || 0
    if (d > 0) {
      setDuration(d)
      if (ep) saveDuration(ep.id, d)
    }
    const v = a.video as HTMLVideoElement | undefined
    if (v?.videoWidth && v?.videoHeight) setVidSize({ w: v.videoWidth, h: v.videoHeight })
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
  const patchDrawerOpen = (on: boolean) => {
    setDrawerOpen(on)
    saveDrawerOpen(on)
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
    setBoostOn(true); saveBoostOn(true)
    setBoostMul(3); saveBoostMul(3)
    setDefRate(1.25); saveDefRate(1.25)
    setDefQuality('720p'); saveDefQuality('720p')
    setDrawerOpen(true); saveDrawerOpen(true)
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

  const retry = () => setRetryTick((n) => n + 1)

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
  const intro = useMemo(() => (detail?.description || '').trim(), [detail?.description])

  return (
    <div
      className={`${css.root} ${controlsOn && !clean ? '' : css.hideCursor} ${clean ? css.clean : ''}`}
      onMouseMove={clean ? undefined : pokeControls}
      onMouseLeave={() => playing && setControlsOn(false)}
    >
      {/* 左：播放卡片（画面 + HUD） */}
      <div className={css.playerCard} onWheel={onWheel}>
      {/* 画面层：竖屏内容按高度居中，两侧黑边 */}
      <div
        className={css.stage}
        onClick={() => {
          /* 长按倍速松手后的 click 不触发暂停/退出清屏 */
          if (longFired.current) {
            longFired.current = false
            return
          }
          if (clean) {
            setClean(false)
            pokeControls()
            return
          }
          togglePlay()
        }}
        onDoubleClick={toggleFullscreen}
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={onStagePointerUp}
        onPointerCancel={onStagePointerUp}
        onPointerLeave={onStagePointerUp}
      >
        {phase === 'ready' && src && ep && (
          <ArtStage
            key={`${ep.id}-${quality}`}
            url={src}
            rate={rate}
            onReady={(a) => {
              artRef.current = a
            }}
            onMeta={handleMeta}
            onTime={handleTime}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={handleEnded}
          />
        )}

        {/* 弹幕层：在画面内核之上、HUD 之下，不拦鼠标 */}
        {dmSet.on && phase === 'ready' && dmView.length > 0 && (!clean || dmSet.cleanHide) && (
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
          const rows: Array<[string, string]> = [
            ['剧集', `${idx + 1}/${eps.length} · ${ep?.id ?? '—'}`],
            ['状态', `${phase} · prep ${Math.round(prep * 100)}%`],
            ['清晰度', `${quality} · ${rate}× · ${playing ? '播放中' : '暂停'}`],
            ['时间', `${fmtClock(current)} / ${fmtClock(duration)}`],
            ['缓冲', `${pct.toFixed(1)}% · ${segs} 段`],
            ['分辨率', vidSize.w ? `${vidSize.w}×${vidSize.h}` : '—'],
            ['就绪', `${rs} · ${ns}`],
            ['掉帧', q ? `${q.droppedVideoFrames} / ${q.totalVideoFrames}` : '—'],
            ['准备', loadMs ? `${loadMs} ms` : '—'],
            ['源', src ? `${src.slice(-52)}` : '—'],
          ]
          return (
            <div className={css.dbg} data-tick={dbgTick}>
              <div className={css.dbgHead}>调试</div>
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
        {phase === 'preparing' && (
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

        {/* 暂停大按钮 */}
        {phase === 'ready' && !playing && (
          <button className={css.bigPlay} onClick={togglePlay} aria-label="播放">
            <svg viewBox="0 0 24 24" width="34" height="34">
              <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
            </svg>
          </button>
        )}
      </div>

      {/* 顶部栏 */}
      <div className={`${css.top} ${controlsOn && !clean ? '' : css.fadeOut}`}>
        <div className={css.topScrim} />
        <div className={css.topRow}>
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
        </div>
      </div>

      {/* 底部信息 + 控件 */}
      <div className={`${css.bottom} ${controlsOn && !clean ? '' : css.fadeOut}`}>
        <div className={css.bottomScrim} />
        <div className={css.info}>
          {intro && <div className={css.intro}>{intro}</div>}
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

              <span className={css.timeCode}>
                {fmtClock(seekLabel)}<i>/</i>{fmtClock(duration)}
              </span>

              {/* 发弹幕：输入框常驻在左侧，回车发送 */}
              <div className={css.dmField}>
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
                      e.currentTarget.blur()
                    }
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                />
                <button
                  className={css.dmSend}
                  disabled={!dmText.trim() || dmSending}
                  onClick={() => void submitDm()}
                >
                  {dmSending ? '…' : '发送'}
                </button>
              </div>

              <div className={css.menuWrap}>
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
                    <div className={css.dmSwitchRow}>
                      <span>清屏时显示弹幕</span>
                      <button
                        className={`${css.dmSw} ${dmSet.cleanHide ? css.dmSwOn : ''}`}
                        onClick={() => patchDmSet({ cleanHide: !dmSet.cleanHide })}
                        aria-pressed={dmSet.cleanHide}
                        aria-label="清屏时显示弹幕"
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
                  </div>
                )}
              </div>

            </div>

            <div className={css.btnRight}>
              <div className={css.menuWrap}>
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
                        {r === rate && <span className={css.check}>✓</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className={css.menuWrap}>
                <button
                  className={`${css.textBtn} ${showQuality ? css.textBtnOn : ''}`}
                  onClick={() => {
                    setShowQuality((v) => !v)
                    setShowRate(false)
                    setShowEps(false)
                    pokeControls()
                  }}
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
                        {q === quality && <span className={css.check}>✓</span>}
                      </button>
                    ))}
                    <div className={css.qualityHint}>切换后需重新准备本集</div>
                  </div>
                )}
              </div>

              <button
                className={`${css.textBtn} ${autoNext ? css.textBtnOn : ''}`}
                onClick={toggleAutoNext}
                aria-pressed={autoNext}
                title="自动连播下一集"
              >
                连播
              </button>

              <button
                className={`${css.textBtn} ${showEps ? css.textBtnOn : ''}`}
                onClick={() => {
                  setShowEps((v) => !v)
                  setShowQuality(false)
                  setShowRate(false)
                  focusCurrentEp()
                  pokeControls()
                }}
                aria-pressed={showEps}
                title={showEps ? '收起选集面板' : '展开选集面板'}
              >
                选集{eps.length ? ` ${eps.length}` : ''}
              </button>

              <button
                className={css.textBtn}
                onClick={() => {
                  setClean(true)
                  setShowDmSet(false)
                  setShowQuality(false)
                  setShowRate(false)
                  setShowPlaySet(false)
                }}
                title="清屏（只看画面，点画面或 Esc 恢复）"
              >
                清屏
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

                    <div className={css.psGroup}>默认（下次打开剧集生效）</div>

                    <div className={css.dmSwitchRow}>
                      <span>默认打开抽屉</span>
                      <button
                        className={`${css.dmSw} ${drawerOpen ? css.dmSwOn : ''}`}
                        onClick={() => patchDrawerOpen(!drawerOpen)}
                        aria-pressed={drawerOpen}
                        aria-label="进入播放页默认打开右侧抽屉"
                      >
                        <i />
                      </button>
                    </div>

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

                    <div className={css.dmMenuHint}>倍速与清晰度切换立即生效；默认项仅对新打开的剧集生效。</div>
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
      <div className={`${css.sideDrawer} ${showEps && !clean ? css.sideDrawerOpen : ''}`}>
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
        />
      </div>
    </div>
  )
}
