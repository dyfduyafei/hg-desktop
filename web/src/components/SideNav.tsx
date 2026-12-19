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

/** 侧栏分组（按 to 从主导航里取，顺序即展示顺序） */
const GROUPS: { label: string; to: string[] }[] = [
  { label: '发现', to: ['/discover', '/find', '/rank', '/new'] },
  { label: '我的', to: ['/mine/history', '/downloads'] },
]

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
          <Icon name={item.icon} size={18} />
        </span>
        <span className={css.label}>{item.label}</span>
      </button>
    )
  }

  return (
    <nav className={css.side}>
      {/* 红绿灯安全带：系统按钮落在这一列，导航从它下方开始，绝不重叠 */}
      <div className={css.trafficSpace} />

      <button
        className={`${css.userCard} ${isActive(MINE_NAV) ? css.userCardActive : ''}`}
        onClick={() => go(MINE_NAV)}
      >
        <span className={css.avatar}>
          <Icon name="user" size={20} />
        </span>
        <span className={css.userMeta}>
          <span className={css.userName}>未登录</span>
          <span className={css.userSub}>点击登录账号</span>
        </span>
      </button>

      <div className={css.groups}>
        {GROUPS.map((g) => (
          <div key={g.label} className={css.group}>
            <div className={css.groupLabel}>{g.label}</div>
            {g.to.map((to) => {
              const item = MAIN_NAV.find((n) => n.to === to)
              return item ? renderItem(item) : null
            })}
          </div>
        ))}
      </div>

      <div className={css.footer}>{renderItem(SETTINGS_NAV)}</div>
    </nav>
  )
}
