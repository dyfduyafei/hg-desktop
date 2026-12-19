import { Icon } from './Icon'
import { MAIN_NAV, MINE_NAV, SETTINGS_NAV, type NavItem } from '../app/nav'
import { navigate, useRoute } from '../app/router'
import { useNavStore } from '../app/navStore'
import css from './SideNav.module.css'

/** 路由前缀 -> 缓存分组（重复点击当前导航时发刷新信号） */
function groupOf(path: string): string {
  const head = path.split('/').filter(Boolean)[0]
  if (head === 'mine') return 'mine'
  return head ?? 'home'
}

export function SideNav() {
  const route = useRoute()
  const bump = useNavStore((s) => s.bump)

  const isActive = (item: NavItem) => {
    if (item.to === '/mine/history') {
      return route.path === '/mine/history' || route.path === '/'
    }
    if (item.to === MINE_NAV.to) {
      return route.path.startsWith('/mine') && route.path !== '/mine/history'
    }
    return route.path.startsWith(item.match)
  }

  const go = (item: NavItem) => {
    if (isActive(item)) bump(groupOf(item.to)) // 点当前页签：主动刷新
    navigate(item.to)
  }

  const renderItem = (item: NavItem) => {
    const active = isActive(item)
    return (
      <button
        key={item.to}
        className={`${css.item} ${active ? css.active : ''}`}
        onClick={() => go(item)}
        title={item.label}
      >
        <span className={css.icon}>
          <Icon name={item.icon} />
        </span>
        <span className={css.label}>{item.label}</span>
        {active && <span className={css.indicator} />}
      </button>
    )
  }

  return (
    <nav className={css.side}>
      {/* 顶部安全带：macOS 红绿灯落在这一列，导航从它下方开始，绝不重叠 */}
      <div className={css.trafficSpace} />

      <button
        className={`${css.avatar} ${isActive(MINE_NAV) ? css.avatarActive : ''}`}
        onClick={() => go(MINE_NAV)}
        title="我的"
      >
        <Icon name="user" size={26} />
      </button>

      <div className={css.list}>{MAIN_NAV.map(renderItem)}</div>

      <div className={css.footer}>{renderItem(SETTINGS_NAV)}</div>
    </nav>
  )
}
