import { useRef, useState } from 'react'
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

const CLOSE_DELAY = 160

export function SideNav() {
  const route = useRoute()
  const bump = useNavStore((s) => s.bump)
  const [open, setOpen] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  const clearTimer = () => window.clearTimeout(timer.current)
  const handleEnter = () => {
    clearTimer()
    setOpen(true)
  }
  const handleLeave = () => {
    clearTimer()
    timer.current = window.setTimeout(() => setOpen(false), CLOSE_DELAY)
  }

  const isActive = (item: NavItem) => {
    if (item.to === '/mine/history') {
      return route.path === '/mine/history' || route.path === '/'
    }
    return route.path.startsWith(item.match)
  }

  const go = (item: NavItem) => {
    if (isActive(item)) bump(groupOf(item.to)) // 点当前页签：主动刷新
    navigate(item.to)
    setOpen(false) // 选中后收起抽屉，回到内容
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
    <div className={css.dock} onMouseEnter={handleEnter} onMouseLeave={handleLeave}>
      <aside className={css.panel} data-open={open}>
        <button className={css.userCard} onClick={() => navigate(MINE_NAV.to)}>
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
      </aside>
    </div>
  )
}
