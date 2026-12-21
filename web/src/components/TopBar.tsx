import { useRef } from 'react'
import { navigate, useRoute } from '../app/router'
import { useTheme } from '../app/themeStore'
import { isLoggedIn, useAccount } from '../app/accountStore'
import { img } from '../api'
import { Icon } from './Icon'
import { GlobalSearch } from './GlobalSearch'
import { desktopRuntime, setMainAlwaysOnTop, useMainAlwaysOnTop } from '../app/windowMode'
import { toggleMoyu, useMoyu } from '../app/moyu'
import { showUpdateDialog, useUpdateDialog } from '../app/updateDialogStore'
import appIcon from '../assets/app-icon.png'
import css from './TopBar.module.css'

/**
 * 通透标题栏：与内容同色，仅一条下沿细线。
 * 拖窗：自己按指针位移移动窗口（pointerdown 记起点 → pointermove 传位移）。
 * 不走 Tauri 的 data-tauri-drag-region，也不开 movableByWindowBackground：
 * 前者在 WKWebView 上因异步 IPC 被 AppKit 拒绝，后者会把整窗都变成拖动区。
 * 三栏 grid：左品牌、中搜索（相对窗口真正居中）、右操作区。
 */
type Internals = { invoke: (cmd: string, args?: unknown) => Promise<unknown> }

function tauriInvoke(cmd: string, args?: unknown) {
  const internals = (window as unknown as { __TAURI_INTERNALS__?: Internals }).__TAURI_INTERNALS__
  if (!internals) return
  internals.invoke(cmd, args).catch(() => {})
}

/** 标题栏里可拖动/可双击缩放的空白处：控件自己处理交互，不参与拖窗与双击缩放 */
function isInteractive(target: EventTarget | null) {
  return !!(target as HTMLElement | null)?.closest?.(
    'button, input, textarea, select, a, [role="button"], [role="option"], [role="listbox"], [contenteditable="true"]',
  )
}

export function TopBar() {
  const dragRef = useRef<{ x: number; y: number } | null>(null)
  const route = useRoute()
  const showSearch = route.group !== 'settings'
  const { theme, toggle } = useTheme()
  const mainTop = useMainAlwaysOnTop()
  const moyu = useMoyu()
  const loggedIn = useAccount(isLoggedIn)
  const profile = useAccount((s) => s.profile)
  const openLogin = useAccount((s) => s.openLogin)
  const updateDlg = useUpdateDialog()
  const showUpdateBadge =
    updateDlg.promptMode === 'badge' &&
    !updateDlg.open &&
    updateDlg.status === 'available' &&
    Boolean(updateDlg.info?.available) &&
    !['downloading', 'installing', 'restarting'].includes(updateDlg.status)

  return (
    <header
      className={css.topbar}
      onPointerDown={(e) => {
        if (e.button !== 0 || isInteractive(e.target)) return
        dragRef.current = { x: e.screenX, y: e.screenY }
        tauriInvoke('drag_begin')
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          /* 捕获失败也不影响拖窗：位移按 screenX 绝对坐标算 */
        }
      }}
      onPointerMove={() => {
        if (!dragRef.current) return
        tauriInvoke('drag_move')
      }}
      onPointerUp={(e) => {
        if (!dragRef.current) return
        dragRef.current = null
        try {
          e.currentTarget.releasePointerCapture(e.pointerId)
        } catch {
          /* ignore */
        }
        tauriInvoke('drag_end')
      }}
      onPointerCancel={() => {
        dragRef.current = null
        tauriInvoke('drag_end')
      }}
      onDoubleClick={(e) => {
        // 对齐 macOS：双击标题栏空白处缩放/最小化；点在按钮、搜索框等控件上不触发。
        if (isInteractive(e.target)) return
        tauriInvoke('titlebar_double_click')
      }}
    >
      <div className={css.brand}>
        <img className={css.logo} src={appIcon} alt="" draggable={false} />
        <span className={css.name}>HG Desktop</span>
      </div>

      {/* 中间栏：全局搜索（展开面板逻辑照搬旧工程） */}
      <div className={css.searchSlot}>{showSearch ? <GlobalSearch /> : null}</div>

      <div className={css.actions}>
        {showUpdateBadge ? (
          <button
            type="button"
            className={css.updatePill}
            onClick={showUpdateDialog}
            title={`发现新版本 v${updateDlg.info?.version ?? ''}`}
          >
            <span className={css.updateDot} aria-hidden />
            新版本{updateDlg.info?.version ? ` v${updateDlg.info.version}` : ''}
          </button>
        ) : null}

        <button type="button" className={css.iconBtn} onClick={() => navigate('/downloads')}>
          <Icon name="downloads" size={19} />
        </button>

        <button type="button" className={css.iconBtn} onClick={toggle}>
          {theme === 'dark' ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
            </svg>
          )}
        </button>

        <button type="button" className={css.iconBtn} onClick={() => navigate('/settings')}>
          <Icon name="settings" size={19} />
        </button>

        {desktopRuntime && (
          <button
            type="button"
            className={`${css.iconBtn} ${mainTop ? css.iconBtnActive : ''}`}
            aria-pressed={mainTop}
            aria-label={mainTop ? '取消窗口置顶' : '窗口置顶'}
            onClick={() => setMainAlwaysOnTop(!mainTop)}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 17v5" />
              <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
            </svg>
          </button>
        )}

        {desktopRuntime && (
          <button
            type="button"
            className={`${css.iconBtn} ${moyu ? css.iconBtnActive : ''}`}
            aria-pressed={moyu}
            aria-label={moyu ? '退出摸鱼模式' : '摸鱼模式'}
            onClick={() => toggleMoyu()}
          >
            {moyu ? (
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M2.9 12S6.5 6.7 12 6.7 21.1 12 21.1 12 17.5 17.3 12 17.3 2.9 12 2.9 12Z" />
                <circle cx="12" cy="12" r="2.6" />
                <path d="M4.4 4.4 19.6 19.6" />
              </svg>
            ) : (
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M2.9 12S6.5 6.7 12 6.7 21.1 12 21.1 12 17.5 17.3 12 17.3 2.9 12 2.9 12Z" />
                <circle cx="12" cy="12" r="2.6" />
              </svg>
            )}
          </button>
        )}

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
