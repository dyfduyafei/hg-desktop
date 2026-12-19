import { useRoute } from '../app/router'
import { useTheme } from '../app/themeStore'
import css from './TopBar.module.css'

/**
 * 顶栏：正常文档流占位，搜索胶囊垂直居中；内容紧贴其下。
 * 设置页不显示搜索，但高度保留，所有页面起始线一致。
 */
export function TopBar() {
  const route = useRoute()
  const showSearch = route.group !== 'settings'
  const { theme, toggle } = useTheme()

  return (
    <header className={`${css.topbar} app-drag`}>
      <div className={css.actions}>
        {showSearch && (
          <div className={`${css.search} no-drag`}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.2-3.2" />
            </svg>
            <input placeholder="搜剧名、演员、话题…" readOnly />
          </div>
        )}
        <button
          type="button"
          className={`${css.iconBtn} no-drag`}
          onClick={toggle}
          title={theme === 'dark' ? '切换到浅色' : '切换到深色'}
        >
          {theme === 'dark' ? (
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
            </svg>
          ) : (
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
            </svg>
          )}
        </button>
      </div>
    </header>
  )
}
