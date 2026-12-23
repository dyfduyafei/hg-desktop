import { useEffect, useRef } from 'react'
import Artplayer from 'artplayer'
import { loadMutedDefault } from '../app/playback'

/**
 * ArtPlayer 内核封装。
 *
 * 只接管 <video> 的播放/缓冲/全屏能力与事件，不使用 ArtPlayer 自带控件
 * （底部控制条、中央状态键等由 PlayPage 的 React HUD 统一绘制，方便对齐旧版布局）。
 *
 * 切集 / 换清晰度时父组件用 `key={episodeId+quality}` 整体重建，
 * 因此这里只在挂载时用初始 url 创建一次实例。
 */
export interface ArtStageProps {
  url: string
  rate: number
  onReady?: (art: Artplayer) => void
  onMeta?: (art: Artplayer) => void
  onDuration?: (art: Artplayer) => void
  onTime?: (art: Artplayer) => void
  onPlay?: () => void
  onPause?: () => void
  onLoadingChange?: (loading: boolean) => void
  onEnded?: () => void
  /** 静音状态变化（含默认静音起播的初始态），供 HUD 显示「开启声音」入口 */
  onMutedChange?: (muted: boolean) => void
  /** <video> 发生致命错误（网络/解码/源不支持）；ABORTED(1) 不算失败 */
  onError?: (code: number | null) => void
  /** 点击画面（已接管 ArtPlayer 内置单击播放/暂停），由父级决定退出清屏或切换播放 */
  onSurfaceClick?: () => void
}

export function ArtStage(props: ArtStageProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const artRef = useRef<Artplayer | null>(null)
  const cbRef = useRef(props)
  cbRef.current = props

  useEffect(() => {
    const el = hostRef.current
    const url = cbRef.current.url
    if (!el || !url) return

    const art = new Artplayer({
      container: el,
      url,
      autoplay: true,
      volume: 0.9,
      muted: loadMutedDefault(),
      autoSize: false,
      autoMini: false,
      autoPlayback: false,
      miniProgressBar: false,
      backdrop: false,
      playbackRate: false,
      aspectRatio: false,
      setting: false,
      hotkey: false,
      pip: false,
      airplay: false,
      fullscreen: false,
      fullscreenWeb: false,
      screenshot: false,
      flip: false,
      lock: false,
      // 清空 ArtPlayer 自带右键菜单
      contextmenu: [],
      playsInline: true,
      lang: 'zh-cn',
      theme: '#fe2c55',
      icons: {
        loading:
          '<span class="hg-player-loading-wrap"><span class="hg-player-loading"></span><span class="hg-player-loading-text">加载中…</span></span>',
      },
      moreVideoAttr: { crossOrigin: 'anonymous', preload: 'auto' },
      // 不渲染自带底部控件，全部走 React HUD
      controls: [],
    })
    artRef.current = art
    art.playbackRate = cbRef.current.rate

    art.on('ready', () => {
      // 关掉 ArtPlayer 自带的左上角提示气泡（“播放”等），避免和 HUD 打架
      art.notice.show = ''
      cbRef.current.onMutedChange?.(Boolean(art.video?.muted))
      cbRef.current.onReady?.(art)
    })
    // 只要 <video> 的音量/静音态变化就同步，ArtPlayer 内部设置与外部直接改 video 都能覆盖
    art.on('video:volumechange', () => cbRef.current.onMutedChange?.(Boolean(art.video?.muted)))
    art.on('video:loadedmetadata', () => cbRef.current.onMeta?.(art))
    art.on('video:durationchange', () => cbRef.current.onDuration?.(art))
    art.on('video:timeupdate', () => cbRef.current.onTime?.(art))
    art.on('video:play', () => cbRef.current.onPlay?.())
    art.on('video:pause', () => cbRef.current.onPause?.())
    art.on('video:ended', () => cbRef.current.onEnded?.())

    const emitLoading = (loading: boolean) => cbRef.current.onLoadingChange?.(loading)
    const beginLoading = () => emitLoading(true)
    const endLoading = () => {
      const video = art.video
      if (!video || (!video.seeking && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA)) {
        emitLoading(false)
      }
    }
    art.on('video:loadstart', beginLoading)
    art.on('video:waiting', beginLoading)
    art.on('video:seeking', beginLoading)
    art.on('video:canplay', endLoading)
    art.on('video:playing', endLoading)
    art.on('video:seeked', endLoading)
    art.on('video:error', () => {
      emitLoading(false)
      const code = art.video?.error?.code ?? null
      // 切集/主动中断会产生 ABORTED，不是播放失败，避免误触发兜底回退
      if (code === 1) return
      cbRef.current.onError?.(code)
    })

    // ArtPlayer 桌面端会在 <video> 上硬编码「单击 toggle、双击全屏」，
    // 而外层 React 还要做清屏退出/长按吞 click，两边各切一次会互相抵消
    // （正常点一下像没反应，清屏退出时又误触发暂停）。
    // 在宿主捕获阶段截断画面 click，统一交给父级 onSurfaceClick；
    // 只拦 click，pointer 事件照常，长按倍速不受影响。
    const onSurfaceClick = (e: MouseEvent) => {
      e.stopPropagation()
      cbRef.current.onSurfaceClick?.()
    }
    el.addEventListener('click', onSurfaceClick, true)

    emitLoading(true)

    // autoplay 被浏览器拦截时静默，等用户点播放
    void art.play?.().catch(() => undefined)

    return () => {
      el.removeEventListener('click', onSurfaceClick, true)
      artRef.current = null
      art.destroy(true)
    }
  }, [])

  // 倍速运行中切换
  useEffect(() => {
    if (artRef.current) artRef.current.playbackRate = props.rate
  }, [props.rate])

  // 切集 / 换流：同一实例内 switchUrl，避免 destroy 重建导致黑场与弹幕引擎重置。
  // 首次挂载的 url 由上面的创建 effect 消费，这里跳过，避免重复加载。
  const consumedUrlRef = useRef(props.url)
  useEffect(() => {
    const art = artRef.current
    const next = props.url
    if (!art || !next || next === consumedUrlRef.current) return
    consumedUrlRef.current = next
    cbRef.current.onLoadingChange?.(true)
    try {
      const ret = art.switchUrl(next) as unknown as Promise<unknown> | undefined
      if (ret && typeof ret.catch === 'function') ret.catch(() => undefined)
    } catch {
      /* switchUrl 失败时由 onError 兜底 */
    }
  }, [props.url])

  return <div ref={hostRef} className="hg-art-host" />
}
