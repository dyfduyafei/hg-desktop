import { useEffect, useRef } from 'react'
import Artplayer from 'artplayer'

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
  onTime?: (art: Artplayer) => void
  onPlay?: () => void
  onPause?: () => void
  onEnded?: () => void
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
      moreVideoAttr: { crossOrigin: 'anonymous', preload: 'auto' },
      // 不渲染自带底部控件，全部走 React HUD
      controls: [],
    })
    artRef.current = art
    art.playbackRate = cbRef.current.rate

    art.on('ready', () => {
      // 关掉 ArtPlayer 自带的左上角提示气泡（“播放”等），避免和 HUD 打架
      art.notice.show = ''
      cbRef.current.onReady?.(art)
    })
    art.on('video:loadedmetadata', () => cbRef.current.onMeta?.(art))
    art.on('video:timeupdate', () => cbRef.current.onTime?.(art))
    art.on('video:play', () => cbRef.current.onPlay?.())
    art.on('video:pause', () => cbRef.current.onPause?.())
    art.on('video:ended', () => cbRef.current.onEnded?.())

    // autoplay 被浏览器拦截时静默，等用户点播放
    void art.play?.().catch(() => undefined)

    return () => {
      artRef.current = null
      art.destroy(true)
    }
  }, [])

  // 倍速运行中切换
  useEffect(() => {
    if (artRef.current) artRef.current.playbackRate = props.rate
  }, [props.rate])

  return <div ref={hostRef} className="hg-art-host" />
}
