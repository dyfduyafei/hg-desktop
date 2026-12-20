import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  loadDuration,
  loadPosition,
  loadQuality,
  loadRate,
  notifyHistoryChanged,
  PLAY_RATES,
  saveAutoNext,
  saveDuration,
  savePosition,
  saveQuality,
  saveRate,
  type PlayRate,
} from '../app/playback'
import { ArtStage } from './ArtStage'
import { PlaySidePanel } from './PlaySidePanel'
import { DanmakuLayer } from './DanmakuLayer'
import type Artplayer from 'artplayer'
import css from './PlayPage.module.css'

type Phase = 'meta' | 'preparing' | 'ready' | 'error'

/** 准备轮询的最长等待：整集下载 + 解密重封装，给足 2 分钟 */
const PREPARE_TIMEOUT = 120_000
const STATUS_INTERVAL = 700
const SAVE_INTERVAL = 3_000
const SYNC_INTERVAL = 15_000

type DmSet = { opacity: number; scale: number; ratio: number }
const DM_DEFAULT: DmSet = { opacity: 0.85, scale: 1, ratio: 0.68 }
const DM_SCALES: { k: string; label: string; v: number }[] = [
  { k: 's', label: '小', v: 0.8 },
  { k: 'm', label: '中', v: 1 },
  { k: 'l', label: '大', v: 1.25 },
]
const DM_RATIOS: { k: string; label: string; v: number }[] = [
  { k: 'a', label: '1/4', v: 0.28 },
  { k: 'b', label: '1/2', v: 0.5 },
  { k: 'c', label: '2/3', v: 0.68 },
  { k: 'd', label: '全屏', v: 1 },
]

export function PlayPage() {
  const route = useRoute()
  const seriesId = route.segments[1] ?? ''
  const routeNumber = Math.max(1, Number(route.segments[2]) || 1)

  const [detail, setDetail] = useState<SeriesDetail | null>(null)
  const [eps, setEps] = useState<Episode[]>([])
  const [idx, setIdx] = useState(0)
  const [metaErr, setMetaErr] = useState('')

  const [quality, setQuality] = useState<Quality>(loadQuality)
  const [rate, setRate] = useState<PlayRate>(loadRate)
  const [autoNext, setAutoNext] = useState<boolean>(loadAutoNext)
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
  const [dmOn, setDmOn] = useState(() => localStorage.getItem('hongguo.dmOn') !== '0')
  /* 弹幕偏好：不透明度 / 字号 / 占据画面高度 */
  const [dmSet, setDmSet] = useState<DmSet>(() => {
    try {
      const raw = localStorage.getItem('hongguo.dmSet')
      if (raw) return { ...DM_DEFAULT, ...(JSON.parse(raw) as Partial<DmSet>) }
    } catch {
      /* 脏数据就回落默认 */
    }
    return DM_DEFAULT
  })
  /* 控件区里的弹幕设置面板 / 发弹幕输入条 */
  const [showDmSet, setShowDmSet] = useState(false)
  const [dmFocus, setDmFocus] = useState(false)
  const [dmText, setDmText] = useState('')
  const [dmSending, setDmSending] = useState(false)
  const [dmTip, setDmTip] = useState('')
  const [seeking, setSeeking] = useState<number | null>(null)
  const [buffered, setBuffered] = useState(0)

  const [showEps, setShowEps] = useState(true)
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
    hideTimer.current = window.setTimeout(() => {
      const a = artRef.current
      /* 弹幕设置/发送条打开时钉住控件，别让用户填到一半消失 */
      if (
        a && a.video && !a.video.paused &&
        !showEps && !showQuality && !showRate && !showDmSet && !dmFocus
      ) {
        setControlsOn(false)
        setShowQuality(false)
        setShowRate(false)
      }
    }, 3000)
  }, [showEps, showQuality, showRate, showDmSet, dmFocus])

  useEffect(() => {
    pokeControls()
    return () => window.clearTimeout(hideTimer.current)
  }, [playing, phase, pokeControls])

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

  /* 每帧读一次真实播放时间，弹幕才会顺（currentRef 只有 4Hz） */
  const getVideoTime = useCallback(() => {
    const a = artRef.current
    const t = a?.currentTime
    return typeof t === 'number' && Number.isFinite(t) ? t : currentRef.current
  }, [])

  const toggleDm = useCallback(() => {
    setDmOn((v) => {
      localStorage.setItem('hongguo.dmOn', v ? '0' : '1')
      return !v
    })
    pokeControls()
  }, [pokeControls])

  const patchDmSet = useCallback((p: Partial<DmSet>) => {
    setDmSet((prev) => {
      const next = { ...prev, ...p }
      localStorage.setItem('hongguo.dmSet', JSON.stringify(next))
      return next
    })
  }, [])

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
        if (showQuality) return setShowQuality(false)
        if (showRate) return setShowRate(false)
        if (showEps) return setShowEps(false)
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
  }, [togglePlay, seekTo, pokeControls, showEps, showQuality, showRate, stepEp])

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

  const changeRate = (r: PlayRate) => {
    setRate(r)
    saveRate(r)
    setShowRate(false)
  }

  const toggleAutoNext = () => {
    setAutoNext((v) => {
      saveAutoNext(!v)
      return !v
    })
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
    saveQuality(q)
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
      className={`${css.root} ${controlsOn ? '' : css.hideCursor}`}
      onMouseMove={pokeControls}
      onMouseLeave={() => playing && setControlsOn(false)}
    >
      {/* 左：播放卡片（画面 + HUD） */}
      <div className={css.playerCard} onWheel={onWheel}>
      {/* 画面层：竖屏内容按高度居中，两侧黑边 */}
      <div className={css.stage} onClick={togglePlay} onDoubleClick={toggleFullscreen}>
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
        {dmOn && phase === 'ready' && dm.length > 0 && (
          <DanmakuLayer
            items={dm}
            getTime={getVideoTime}
            videoW={vidSize.w}
            videoH={vidSize.h}
            opacity={dmSet.opacity}
            fontScale={dmSet.scale}
            areaRatio={dmSet.ratio}
          />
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
      <div className={`${css.top} ${controlsOn ? '' : css.fadeOut}`}>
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
      <div className={`${css.bottom} ${controlsOn ? '' : css.fadeOut}`}>
        <div className={css.bottomScrim} />
        <div className={css.info}>
          {intro && <div className={css.intro}>{intro}</div>}
        </div>

        <div className={css.controls}>
          <div className={css.scrubRow}>
            <span className={css.time}>{fmtClock(seekLabel)}</span>
            <div className={css.track} onPointerDown={onScrub}>
              <div className={css.trackBuffered} style={{ width: `${buffered * 100}%` }} />
              <div className={css.trackFill} style={{ width: `${progressRatio * 100}%` }} />
              <div className={css.trackKnob} style={{ left: `${progressRatio * 100}%` }} />
            </div>
            <span className={css.time}>{fmtClock(duration)}</span>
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
                  弹幕{dmOn ? (dm.length ? ` ${dm.length}` : '') : ' 关'}
                </button>
                {showDmSet && (
                  <div className={css.dmMenu}>
                    <div className={css.dmMenuHead}>
                      <span className={css.dmMenuTitle}>弹幕</span>
                      <button
                        className={`${css.dmPill} ${dmOn ? css.dmPillOn : ''}`}
                        onClick={toggleDm}
                        aria-pressed={dmOn}
                      >
                        {dmOn ? '开' : '关'}
                      </button>
                    </div>

                    <div className={css.dmLabel}>
                      <span>不透明度</span>
                      <b>{Math.round(dmSet.opacity * 100)}%</b>
                    </div>
                    <input
                      className={css.dmRange}
                      type="range"
                      min={20}
                      max={100}
                      step={5}
                      value={Math.round(dmSet.opacity * 100)}
                      onChange={(e) => patchDmSet({ opacity: Number(e.target.value) / 100 })}
                      onPointerDown={(e) => e.stopPropagation()}
                    />

                    <div className={css.dmLabel}>
                      <span>字号</span>
                    </div>
                    <div className={css.dmPills}>
                      {DM_SCALES.map((s) => (
                        <button
                          key={s.k}
                          className={`${css.dmPill} ${s.v === dmSet.scale ? css.dmPillOn : ''}`}
                          onClick={() => patchDmSet({ scale: s.v })}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>

                    <div className={css.dmLabel}>
                      <span>显示区域</span>
                    </div>
                    <div className={css.dmPills}>
                      {DM_RATIOS.map((s) => (
                        <button
                          key={s.k}
                          className={`${css.dmPill} ${s.v === dmSet.ratio ? css.dmPillOn : ''}`}
                          onClick={() => patchDmSet({ ratio: s.v })}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>

                    <div className={css.dmMenuHint}>这一集共 {dm.length} 条弹幕</div>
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
            </div>
          </div>
        </div>
      </div>

      </div>
      {/* /播放卡片 */}

      {/* 右：抽屉式面板（默认打开，可关闭；关闭后播放卡自动铺满） */}
      <div className={`${css.sideDrawer} ${showEps ? css.sideDrawerOpen : ''}`}>
        <PlaySidePanel
          title={title}
          total={eps.length}
          eps={eps}
          idx={idx}
          detail={detail}
          seriesId={seriesId}
          episodeId={ep?.id}
          danmaku={dm}
          current={current}
          onSeek={seekTo}
          onPick={goEp}
          onClose={() => setShowEps(false)}
        />
      </div>
    </div>
  )
}
