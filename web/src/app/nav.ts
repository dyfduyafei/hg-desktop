export type IconName =
  | 'user'
  | 'history'
  | 'discover'
  | 'find'
  | 'rank'
  | 'new'
  | 'downloads'
  | 'settings'

export interface NavItem {
  /** 命中的路由前缀（用于高亮） */
  match: string
  to: string
  label: string
  icon: IconName
}

/** 主导航（“我的”头像在顶部，设置沉底，其余在中间） */
export const MAIN_NAV: NavItem[] = [
  { match: '/discover', to: '/discover', label: '刷剧', icon: 'discover' },
  { match: '/find', to: '/find', label: '筛选', icon: 'find' },
  { match: '/rank', to: '/rank', label: '排行', icon: 'rank' },
  { match: '/new', to: '/new', label: '新剧', icon: 'new' },
  { match: '/downloads', to: '/downloads', label: '下载', icon: 'downloads' },
  { match: '/mine/history', to: '/mine/history', label: '历史', icon: 'history' },
]

export const MINE_NAV: NavItem = {
  match: '/mine',
  to: '/mine/history',
  label: '我的',
  icon: 'user',
}

/**
 * 侧栏默认排列：历史 / 下载在前，其后为内容频道。
 * 用户在设置里的排序与启停以这份顺序为基准做合并。
 */
export const DEFAULT_NAV_ORDER: string[] = [
  '/mine/history',
  '/downloads',
  '/discover',
  '/find',
  '/rank',
  '/new',
]

export const SETTINGS_NAV: NavItem = {
  match: '/settings',
  to: '/settings',
  label: '设置',
  icon: 'settings',
}

/** 我的页内部 tab */
export const MINE_TABS = [
  { key: 'history', label: '历史' },
  { key: 'fav', label: '收藏' },
  { key: 'reserve', label: '预约' },
  { key: 'like', label: '点赞' },
  { key: 'follow', label: '追剧' },
] as const
