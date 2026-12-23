import { useEffect, useRef, useState } from 'react'
import { goBack, navigate, useRoute } from '../app/router'
import { useTheme } from '../app/themeStore'
import { useTopBarConfig, type TopBarActionKey } from '../app/topBarConfig'
import { isLoggedIn, useAccount } from '../app/accountStore'
import { img } from '../api'
import { Icon } from './Icon'
import { GlobalSearch } from './GlobalSearch'
import { UpdateProgressRing } from './UpdateProgressRing'
import {
  desktopRuntime,
  isDragInteractive,
  setMainAlwaysOnTop,
  titlebarInvoke,
  useMainAlwaysOnTop,
} from '../app/windowMode'
import { getBuildInfo } from '../app/buildInfo'
import { toggleMoyu, useMoyu } from '../app/moyu'
import {
  restartDownloadedUpdate,
  showUpdateDialog,
  useUpdateDialog,
} from '../app/updateDialogStore'
import appIcon from '../assets/app-icon.png'
import css from './TopBar.module.css'

/**
 * 通透标题栏：与内容同色，仅一条下沿细线。
 * 拖窗：自己按指针位移移动窗口（pointerdown 记起点 → pointermove 传位移）。
 * 不走 Tauri 的 data-tauri-drag-region，也不开 movableByWindowBackground：
 * 前者在 WKWebView 上因异步 IPC 被 AppKit 拒绝，后者会把整窗都变成拖动区。
 * 三栏 grid：左品牌、中搜索（相对窗口真正居中）、右操作区。
 */
export function TopBar() {
  const dragRef = useRef<{ x: number; y: number } | null>(null)
  const isDevServer = import.meta.env.DEV
  const [nativeDebug, setNativeDebug] = useState(false)
  const [debugDataDir, setDebugDataDir] = useState('')
  const route = useRoute()
  const debugBuild = isDevServer || nativeDebug

  useEffect(() => {
    let alive = true
    void getBuildInfo().then((info) => {
      if (!alive || !info) return
      setNativeDebug(info.debug)
      setDebugDataDir(info.dataDir)
    })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (!debugBuild) {
      document.title = 'HG Desktop'
      return
    }
    document.title = isDevServer ? 'HG Desktop Dev' : 'HG Desktop Debug'
  }, [debugBuild, isDevServer])
  const showSearch = route.group !== 'settings'
  /* 红绿灯右侧的统一返回：常驻占位，避免品牌图标随页面来回移动。
     只有「从别处进入」的页面可点，主导航页置灰禁用。
     沉浸态（竖屏/小窗）下 AppShell 隐藏整条标题栏，播放页自己的返回按钮接管。 */
  const canGoBack =
    route.group === 'play' ||
    route.group === 'series' ||
    route.group === 'actor' ||
    route.group === 'search'
  const backFallback = route.group === 'play' ? `/series/${route.segments[1] ?? ''}` : '/'
  const theme = useTheme((s) => s.theme)
  const toggleThemeMode = useTheme((s) => s.toggle)
  const brandVisible = useTopBarConfig((s) => s.brandVisible)
  const actionOrder = useTopBarConfig((s) => s.order)
  const actionHidden = useTopBarConfig((s) => s.hidden)
  const mainTop = useMainAlwaysOnTop()
  const moyu = useMoyu()
  const loggedIn = useAccount(isLoggedIn)
  const profile = useAccount((s) => s.profile)
  const openLogin = useAccount((s) => s.openLogin)
  const updateDlg = useUpdateDialog()
  const updateStatus = updateDlg.status
  const updatePercent = updateDlg.progress?.percent ?? 0
  const showUpdateBadge =
    updateDlg.promptMode === 'badge' &&
    !updateDlg.open &&
    updateStatus === 'available' &&
    Boolean(updateDlg.info?.available)
  const showDownloadPill = updateStatus === 'downloading'
  const showReadyPill = updateStatus === 'ready'
  const showInstallPill = updateStatus === 'installing' || updateStatus === 'restarting'
  const showErrorPill = updateStatus === 'error' && !updateDlg.open
  const errorPillText =
    updateDlg.retryAction === 'download'
      ? '下载失败'
      : updateDlg.retryAction === 'restart'
        ? '安装失败'
        : updateDlg.retryAction === 'check'
          ? '检查失败'
          : '更新失败'
  const isDark = theme === 'dark'
  const themeTitle = isDark ? '深色模式，点击切换浅色' : '浅色模式，点击切换深色'

  const renderAction = (key: TopBarActionKey) => {
    if (actionHidden[key]) return null
    if ((key === 'pin' || key === 'moyu') && !desktopRuntime) return null

    if (key === 'downloads') {
      return (
        <button
          key={key}
          type="button"
          className={css.iconBtn}
          onClick={() => navigate('/downloads')}
          title="下载"
        >
          <Icon name="downloads" size={19} />
        </button>
      )
    }

    if (key === 'theme') {
      return (
        <button
          key={key}
          type="button"
          className={css.iconBtn}
          onClick={toggleThemeMode}
          title={themeTitle}
          aria-label={themeTitle}
        >
          <span className={css.themeIconWrap} aria-hidden="true">
            <svg
              className={`${css.themeIcon} ${css.themeIconSun} ${isDark ? '' : css.themeIconOn}`}
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            >
              <circle cx="12" cy="12" r="4.4" />
              <path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.4 5.4l1.7 1.7M16.9 16.9l1.7 1.7M18.6 5.4l-1.7 1.7M7.1 16.9l-1.7 1.7" />
            </svg>
            <svg
              className={`${css.themeIcon} ${css.themeIconMoon} ${isDark ? css.themeIconOn : ''}`}
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4 8.4 8.4 0 1 0 20 14.2Z" />
            </svg>
          </span>
        </button>
      )
    }

    if (key === 'settings') {
      return (
        <button
          key={key}
          type="button"
          className={css.iconBtn}
          onClick={() => navigate('/settings')}
          title="设置"
        >
          <Icon name="settings" size={19} />
        </button>
      )
    }

    if (key === 'pin') {
      return (
        <button
          key={key}
          type="button"
          className={`${css.iconBtn} ${mainTop ? css.iconBtnActive : ''}`}
          aria-pressed={mainTop}
          aria-label={mainTop ? '取消窗口置顶' : '窗口置顶'}
          title={mainTop ? '取消窗口置顶' : '窗口置顶'}
          onClick={() => setMainAlwaysOnTop(!mainTop)}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 17v5" />
            <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
          </svg>
        </button>
      )
    }

    return (
      <button
        key={key}
        type="button"
        className={`${css.iconBtn} ${moyu ? css.iconBtnActive : ''}`}
        aria-pressed={moyu}
        aria-label={moyu ? '退出摸鱼模式' : '摸鱼模式'}
        title={moyu ? '退出摸鱼模式' : '摸鱼模式'}
        onClick={() => toggleMoyu()}
      >
        {moyu ? (
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.9 12S6.5 6.7 12 6.7 21.1 12 21.1 12 17.5 17.3 12 17.3 2.9 12 2.9 12Z" />
            <circle cx="12" cy="12" r="2.6" />
            <path d="M4.4 4.4 19.6 19.6" />
          </svg>
        ) : (
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.9 12S6.5 6.7 12 6.7 21.1 12 21.1 12 17.5 17.3 12 17.3 2.9 12 2.9 12Z" />
            <circle cx="12" cy="12" r="2.6" />
          </svg>
        )}
      </button>
    )
  }

  return (
    <header
      className={css.topbar}
      onPointerDown={(e) => {
        if (e.button !== 0 || isDragInteractive(e.target)) return
        dragRef.current = { x: e.screenX, y: e.screenY }
        titlebarInvoke('drag_begin')
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          /* 捕获失败也不影响拖窗：位移按 screenX 绝对坐标算 */
        }
      }}
      onPointerMove={() => {
        if (!dragRef.current) return
        titlebarInvoke('drag_move')
      }}
      onPointerUp={(e) => {
        if (!dragRef.current) return
        dragRef.current = null
        try {
          e.currentTarget.releasePointerCapture(e.pointerId)
        } catch {
          /* ignore */
        }
        titlebarInvoke('drag_end')
      }}
      onPointerCancel={() => {
        dragRef.current = null
        titlebarInvoke('drag_end')
      }}
      onDoubleClick={(e) => {
        // 对齐 macOS：双击标题栏空白处缩放/最小化；点在按钮、搜索框等控件上不触发。
        if (isDragInteractive(e.target)) return
        titlebarInvoke('titlebar_double_click')
      }}
    >
      {/* 左：红绿灯右侧先是返回按钮，再是品牌（品牌可单独关掉，返回不受影响） */}
      <div className={css.brand}>
        {/* 常驻占位：禁用态保留 32px 热区与 11px 间距，品牌图标位置不随路由变化 */}
        <button
          type="button"
          className={css.backBtn}
          disabled={!canGoBack}
          onClick={() => goBack(backFallback)}
          aria-label="返回"
          title={canGoBack ? '返回上一页' : '已在主页面'}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
            <path
              d="M15 5l-7 7 7 7"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        {brandVisible ? (
          <>
            <img className={css.logo} src={appIcon} alt="" draggable={false} />
            <span className={css.name}>HG Desktop</span>
            {debugBuild ? (
              <span
                className={css.devBadge}
                title={
                  debugDataDir
                    ? `本地调试版 · 数据目录：${debugDataDir}`
                    : '本地调试版：不会替换已安装的正式应用'
                }
              >
                DEBUG
              </span>
            ) : null}
          </>
        ) : null}
      </div>

      {/* 中间栏：全局搜索（展开面板逻辑照搬旧工程） */}
      <div className={css.searchSlot}>{showSearch ? <GlobalSearch /> : null}</div>

      <div className={css.actions}>
        {showUpdateBadge ? (
          <button
            type="button"
            className={`${css.updatePill} ${css.updatePillSoft}`}
            onClick={showUpdateDialog}
            title={`发现新版本 v${updateDlg.info?.version ?? ''}`}
          >
            <Icon name="downloads" size={14} />
            新版本{updateDlg.info?.version ? ` v${updateDlg.info.version}` : ''}
          </button>
        ) : null}

        {showDownloadPill ? (
          <button
            type="button"
            className={`${css.updatePill} ${css.updatePillProgress}`}
            onClick={showUpdateDialog}
            title="查看下载进度"
          >
            <UpdateProgressRing percent={updatePercent} size={14} stroke={2.4} />
            <span>{updatePercent}%</span>
          </button>
        ) : null}

        {showReadyPill ? (
          <button
            type="button"
            className={`${css.updatePill} ${css.updatePillSoft} ${css.updatePillReady}`}
            onClick={() => void restartDownloadedUpdate()}
            title="重启并完成安装"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <path d="M21 3v6h-6" />
            </svg>
            重启更新
          </button>
        ) : null}

        {showInstallPill ? (
          <button
            type="button"
            className={`${css.updatePill} ${css.updatePillProgress}`}
            onClick={showUpdateDialog}
            title="查看更新安装状态"
          >
            <span className={css.updateMiniSpinner} />
            {updateStatus === 'restarting' ? '重启中…' : '安装中…'}
          </button>
        ) : null}

        {showErrorPill ? (
          <button
            type="button"
            className={`${css.updatePill} ${css.updatePillSoft}`}
            onClick={showUpdateDialog}
            title="查看更新失败原因和重试选项"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M12 8v5" />
              <path d="M12 16.5h.01" />
              <path d="M10.3 3.9 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
            </svg>
            {errorPillText}
          </button>
        ) : null}

        {actionOrder.map(renderAction)}

        <button
          type="button"
          className={`${css.login} ${loggedIn && profile?.avatar ? css.loginAvatarPill : ''}`}
          onClick={() => (loggedIn ? navigate('/mine/history') : openLogin())}
        >
          {loggedIn && profile?.avatar ? (
            <img className={css.loginAvatar} src={img(profile.avatar)} alt="" draggable={false} />
          ) : (
            <Icon name="user" size={15} />
          )}
          <span>{loggedIn ? profile?.nickname || '我的' : '登录'}</span>
        </button>
      </div>
    </header>
  )
}
