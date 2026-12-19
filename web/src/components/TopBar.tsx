import { useRef } from 'react'
import { navigate, useRoute } from '../app/router'
import { useTheme } from '../app/themeStore'
import { isLoggedIn, useAccount } from '../app/accountStore'
import { img } from '../api'
import { Icon } from './Icon'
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

/** 标题栏里可拖动的空白处：按钮 / 输入框 / 链接自己处理点击，不参与拖窗 */
function isInteractive(target: EventTarget | null) {
  return !!(target as HTMLElement | null)?.closest?.('button, input, a, [role="button"]')
}

export function TopBar() {
  const dragRef = useRef<{ x: number; y: number } | null>(null)
  const route = useRoute()
  const showSearch = route.group !== 'settings'
  const { theme, toggle } = useTheme()
  const loggedIn = useAccount(isLoggedIn)
  const profile = useAccount((s) => s.profile)
  const openLogin = useAccount((s) => s.openLogin)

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
    >
      <div className={css.brand}>
        <img className={css.logo} src={appIcon} alt="" draggable={false} />
        <span className={css.name}>HG Desktop</span>
      </div>

      {showSearch && (
        <div className={css.search}>
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.2-3.2" />
          </svg>
          <input placeholder="搜索短剧、演员…" readOnly />
        </div>
      )}

      <div className={css.actions}>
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

        <button
          type="button"
          className={css.login}
          onClick={() => (loggedIn ? navigate('/mine/history') : openLogin())}
        >
          {loggedIn && profile?.avatar ? (
            <img className={css.loginAvatar} src={img(profile.avatar)} alt="" draggable={false} />
          ) : (
            <Icon name="user" size={15} />
          )}
          <span>{loggedIn ? profile?.nickname || '我的' : '登录'}</span>
        </button>

        <button type="button" className={css.iconBtn} onClick={() => navigate('/settings')}>
          <Icon name="settings" size={19} />
        </button>
      </div>
    </header>
  )
}
