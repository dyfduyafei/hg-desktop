import { Icon } from './Icon'
import { MAIN_NAV, type NavItem } from '../app/nav'
import { navigate, useRoute } from '../app/router'
import { useNavStore } from '../app/navStore'
import css from './SideNav.module.css'

/** 路由前缀 -> 缓存分组（重复点击当前导航时发刷新信号） */
function groupOf(path: string): string {
  const head = path.split('/').filter(Boolean)[0]
  if (head === 'mine') return 'mine'
  return head ?? 'home'
}

/** 导航顺序：历史 / 下载在前，其后为内容频道（纯图标列，无头像与分组标题） */
const ORDER = [
  '/mine/history',
  '/downloads',
  '/discover',
  '/find',
  '/rank',
  '/new',
]

export function SideNav({ immersive = false }: { immersive?: boolean }) {
  const route = useRoute()
  const bump = useNavStore((s) => s.bump)

  const isActive = (item: NavItem) => {
    if (item.to === '/mine/history') {
      return route.path === '/mine/history' || route.path === '/'
    }
    return route.path.startsWith(item.match)
  }

  const go = (item: NavItem) => {
    if (isActive(item)) bump(groupOf(item.to)) // 点当前页签：主动刷新
    navigate(item.to)
  }

  return (
    <>
      {/* 沉浸（播放）态：左缘唤出热区，鼠标贴到最左才把导航滑回 */}
      {immersive && <span className={css.edge} aria-hidden />}
      <aside className={`${css.rail} ${immersive ? css.railImmersive : ''}`}>
        <nav className={css.list}>
        {ORDER.map((to) => {
          const item = MAIN_NAV.find((n) => n.to === to)
          if (!item) return null
          const active = isActive(item)
          return (
            <button
              key={item.to}
              type="button"
              className={`${css.item} ${active ? css.active : ''}`}
              onClick={() => go(item)}
            >
              <span className={css.ico}>
                <Icon name={item.icon} size={20} />
              </span>
              <span className={css.txt}>{item.label}</span>
            </button>
          )
        })}
      </nav>
      </aside>
    </>
  )
}
