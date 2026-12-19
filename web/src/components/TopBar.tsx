import { useRoute } from '../app/router'
import css from './TopBar.module.css'

/**
 * 悬浮顶栏带：正常文档流占位（高 50），搜索胶囊垂直居中在 10~42。
 * 内容区紧贴其下，从根上保证不与胶囊 / 红绿灯重叠。
 * 设置页没有搜索胶囊，但顶栏高度保留，所有页面起始线一致。
 */
export function TopBar() {
  const route = useRoute()
  const showSearch = route.group !== 'settings'

  return (
    <header className={`${css.topbar} app-drag`}>
      {showSearch && (
        <div className={`${css.search} no-drag`}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.2-3.2" />
          </svg>
          <input placeholder="搜剧名、演员、话题…" readOnly />
          <button type="button">搜索</button>
        </div>
      )}
    </header>
  )
}
