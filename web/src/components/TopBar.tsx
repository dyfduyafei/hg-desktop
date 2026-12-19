import { navigate, useRoute } from '../app/router'
import { useTheme } from '../app/themeStore'
import { Icon } from './Icon'
import css from './TopBar.module.css'

/**
 * 通透标题栏：与内容同色、无分隔线。
 * 整条非交互区域通过 data-tauri-drag-region 拖动窗口（Tauri 原生，
 * macOS 不认 CSS -webkit-app-region）；按钮 / 输入框天然不触发拖拽。
 * 三栏 grid：左品牌、中搜索（相对窗口真正居中）、右操作区。
 */
export function TopBar() {
  const route = useRoute()
  const showSearch = route.group !== 'settings'
  const { theme, toggle } = useTheme()

  return (
    <header className={css.topbar} data-tauri-drag-region>
      <div className={css.brand} data-tauri-drag-region>
        <span className={css.logo}>
          <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden>
            <path d="M8 5.5v13l11-6.5z" fill="#fff" />
          </svg>
        </span>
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

        <button type="button" className={css.login} onClick={() => navigate('/mine/history')}>
          <Icon name="user" size={15} />
          <span>登录</span>
        </button>

        <button type="button" className={css.iconBtn} onClick={() => navigate('/settings')}>
          <Icon name="settings" size={19} />
        </button>
      </div>
    </header>
  )
}
