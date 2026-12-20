import { useEffect, useState } from 'react'

/**
 * 极简 hash 路由。
 * 不引 react-router：本项目的核心诉求是“页面常驻、切回不重载、点导航才刷新”，
 * 自写路由 + KeepAlive 比让 Router 卸载/重建 Outlet 更可控。
 */
export interface Route {
  /** 规范化路径，如 /mine/history */
  path: string
  segments: string[]
  query: URLSearchParams
  /** 缓存分组：同组路由共用一个常驻页面实例（如 mine 的各个 tab） */
  group: string
}

function parseHash(): Route {
  const raw = window.location.hash.replace(/^#/, '') || '/'
  const [pathPart, qs] = raw.split('?')
  const path = pathPart || '/'
  const segments = path.split('/').filter(Boolean)
  const head = segments[0] ?? ''

  let group = head || 'home'
  if (head === 'mine') group = 'mine' // 我的页内部 tab 不重建
  if (head === 'play') group = 'play' // 播放页不进 KeepAlive
  if (head === 'series') group = 'series' // 详情页单实例，换剧靠 id 重拉
  if (head === 'search') group = 'search' // 搜索结果页按 q 重拉
  if (head === 'actor') group = 'actor' // 演员主页按 id 重拉

  return { path, segments, query: new URLSearchParams(qs || ''), group }
}

export function navigate(to: string) {
  const target = to.startsWith('#') ? to.slice(1) : to
  if (window.location.hash === `#${target}`) {
    // 同地址手动触发一次 hashchange，供“点当前导航刷新”使用
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  } else {
    window.location.hash = target
  }
}

/** 替换当前历史条目（不新增栈），用于播放页返回兜底等避免历史循环的场景 */
export function replaceNavigate(to: string) {
  const target = to.startsWith('#') ? to.slice(1) : to
  window.history.replaceState(window.history.state, '', `#${target}`)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(parseHash)
  useEffect(() => {
    const onChange = () => setRoute(parseHash())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}
