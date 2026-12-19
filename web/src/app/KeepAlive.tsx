import { useEffect, useState, type ReactNode } from 'react'
import css from './KeepAlive.module.css'

interface KeepAliveProps {
  /** 当前路由分组；访问过的分组会一直保留 DOM，仅切换显隐 */
  group: string
  renderGroup: (group: string) => ReactNode
}

/**
 * 页面缓存容器：
 * - 首次进入某分组才挂载；
 * - 切走用 display:none 隐藏而不是卸载，内部滚动位置、表单、已加载数据都保留；
 * - 不做任何入场/缩放动画，避免“从顶端缩一下”的错觉。
 */
export function KeepAlive({ group, renderGroup }: KeepAliveProps) {
  const [visited, setVisited] = useState<string[]>(() => [group])

  useEffect(() => {
    setVisited((list) => (list.includes(group) ? list : [...list, group]))
  }, [group])

  return (
    <>
      {visited.map((g) => {
        const active = g === group
        return (
          <div
            key={g}
            className={css.pane}
            hidden={!active}
            data-active={active}
            aria-hidden={!active}
          >
            {renderGroup(g)}
          </div>
        )
      })}
    </>
  )
}
