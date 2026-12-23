import { SideNav } from '../components/SideNav'
import { BackToTop } from '../components/BackToTop'
import { useEffect, type CSSProperties } from 'react'
import { TopBar } from '../components/TopBar'
import { LoginSheet } from '../components/LoginSheet'
import { useAccount } from '../app/accountStore'
import { FakeTrafficLights } from '../components/FakeTrafficLights'
import { KeepAlive } from '../app/KeepAlive'
import { navigate, type Route } from '../app/router'
import { CatalogPage } from '../pages/CatalogPage'
import { FindPage } from '../pages/FindPage'
import { RankPage } from '../pages/RankPage'
import { NewPage } from '../pages/NewPage'
import { MinePage } from '../pages/MinePage'
import { SeriesPage } from '../pages/SeriesPage'
import { ActorPage } from '../pages/ActorPage'
import { SearchPage } from '../pages/SearchPage'
import { SettingsPage } from '../pages/SettingsPage'
import { DownloadsPage } from '../pages/DownloadsPage'
import { FeedPage } from '../pages/FeedPage'
import { useMoyuController } from '../app/moyu'
import { PlayPage } from '../pages/PlayPage'
import { DownloadHud } from '../components/DownloadHud'
import { useFrameFill, useImmersive } from '../app/windowMode'
import { clearResumeCard, usePlaySession } from '../app/playSession'
import css from './AppShell.module.css'

/** 按缓存分组渲染常驻页面。新增页面在这里登记即可。 */
function renderGroup(group: string) {
  switch (group) {
    case 'discover':
      return <FeedPage />
    case 'find':
      return <FindPage />
    case 'rank':
      return <RankPage />
    case 'new':
      return <NewPage />
    case 'downloads':
      return <DownloadsPage />
    case 'series':
      return <SeriesPage />
    case 'actor':
      return <ActorPage />
    case 'search':
      return <SearchPage />
    case 'mine':
      return <MinePage />
    case 'settings':
      return <SettingsPage />
    default:
      return <CatalogPage group="home" title="HG Desktop" desc="从左侧边缘唤出导航" />
  }
}

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

/** resume（暂存进度）模式：离开播放页后的一键恢复卡片。 */
function ResumeCard() {
  const session = usePlaySession()
  const card = session.card
  if (!card) return null

  const ratio = card.duration > 0 ? Math.min(1, card.current / card.duration) : 0

  const resume = () => {
    navigate(`/play/${card.seriesId}/${card.epNumber}`)
    clearResumeCard()
  }

  return (
    <div className={css.resumeCard}>
      <button type="button" className={css.resumeMain} onClick={resume} aria-label="继续播放">
        <span className={css.resumeCover}>
          <span className={css.resumeCoverFallback}>▶</span>
          {card.cover ? (
            <img
              src={card.cover}
              alt=""
              draggable={false}
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.currentTarget.style.display = 'none'
              }}
            />
          ) : null}
          <span className={css.resumePlay}>
            <svg viewBox="0 0 24 24" width="20" height="20">
              <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
            </svg>
          </span>
        </span>
        <span className={css.resumeMeta}>
          <span className={css.resumeTitle}>{card.title || '继续播放'}</span>
          <span className={css.resumeEp}>
            第 {card.epNumber} 集 · {fmt(card.current)}
            {card.duration > 0 ? ` / ${fmt(card.duration)}` : ''}
          </span>
          <span className={css.resumeTrack}>
            <i style={{ width: `${ratio * 100}%` }} />
          </span>
        </span>
      </button>
      <button
        type="button"
        className={css.resumeClose}
        aria-label="关闭恢复卡片"
        onClick={clearResumeCard}
      >
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  )
}

export function AppShell({ route }: { route: Route }) {
  // 摸鱼隐身的透明度 / 悬停显形 / 暂停守卫全局只挂一份。
  useMoyuController()
  const refreshAccount = useAccount((s) => s.refresh)
  useEffect(() => {
    void refreshAccount()
  }, [refreshAccount])

  const isPlay = route.group === 'play'
  // 沉浸窄窗（compact 迷你窗）隐藏整条标题栏（含全局搜索）、侧栏与假红绿灯，
  // 让播放画面铺满；「画面铺满」开启时常规大窗也走同一套，关闭后回到桌面框架。
  const immersive = useImmersive()
  const frameFill = useFrameFill()
  const chromeHidden = isPlay && (immersive || frameFill)

  // C 全局小窗：开启总开关且为 watch 模式时，离开 /play 不卸载 PlayPage，以应用内浮层常驻。
  const session = usePlaySession()
  const watchMini =
    !isPlay &&
    session.enabled &&
    session.mode === 'watch' &&
    !!session.identity &&
    !!session.identity.seriesId

  const miniRatio =
    session.identity?.ratio && session.identity.ratio > 0 ? session.identity.ratio : 16 / 9
  const miniWidth = miniRatio < 1 ? 236 : 320

  return (
    <div className={`${css.shell} ${isPlay ? css.shellPlay : ''}`}>
      {/* 仅浏览器预览：补一组假红绿灯，方便对比顶栏对齐；沉浸态隐藏 */}
      {!chromeHidden && <FakeTrafficLights />}
      <LoginSheet />
      {!chromeHidden && <TopBar />}
      <div className={`${css.body} ${isPlay ? css.bodyPlay : ''}`}>
        <main className={css.viewport}>
          {/* 非播放页常驻缓存；播放全屏时不挂载底层，保持原有行为与首屏请求节奏。 */}
          {!isPlay && <KeepAlive group={route.group} renderGroup={renderGroup} />}

          {/* PlayPage 始终在同一包裹层内切换 全屏 / 应用内 mini，避免路由切换时卸载重建。 */}
          {(isPlay || watchMini) && (
            <div
              className={watchMini ? css.miniFrame : css.playFrame}
              style={
                watchMini
                  ? ({ width: `${miniWidth}px`, aspectRatio: String(miniRatio) } as CSSProperties)
                  : undefined
              }
            >
              <PlayPage floating={watchMini} />
            </div>
          )}
        </main>
        {/* 悬浮导航：不占布局，盖在主内容上，左缘悬停滑出；沉浸态隐藏 */}
        {!chromeHidden && <SideNav />}
      </div>
      {/* 长列表一键回顶；播放页是独立沉浸布局，不显示 */}
      {!isPlay && <BackToTop group={route.group} />}
      {/* resume 模式的一键恢复卡片（watch 模式由 mini 播放层自身承载） */}
      {!isPlay && !watchMini && <ResumeCard />}
      {/* 全局下载进度 / 完成提醒，播放页也保留 */}
      <DownloadHud />
    </div>
  )
}
