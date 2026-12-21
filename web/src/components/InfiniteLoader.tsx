import { useEffect, useRef } from 'react'
import css from './InfiniteLoader.module.css'

interface InfiniteLoaderProps {
  /** 服务端是否还有下一页 */
  hasMore: boolean
  /** 当前是否正在拉取（首屏或翻页） */
  loading: boolean
  /** 翻页错误信息；有值时底部显示“重试”而不是哨兵 */
  error?: string
  /** 当前已渲染条数；为 0 时不占底部状态位 */
  count: number
  /** 哨兵进入预加载区 / 点重试时触发 */
  onLoad: () => void
  /** 自定义重试，默认复用 onLoad */
  onRetry?: () => void
  /** 没有更多时的文案；传 null 则到底不占位（沿用各页原有留白风格） */
  endText?: string | null
}

/**
 * 列表底部的无限滚动哨兵：
 * - 自动找最近的滚动容器（项目里是 .scroll-area，兜底 class 含 scroll 的节点）作为 IntersectionObserver root；
 * - 提前 500px 预加载，翻页中/无更多/出错时不重复触发；
 * - 翻页失败保留已加载内容，只在底部给“重试”，不把整页网格替换成错误页。
 */
export function InfiniteLoader({
  hasMore,
  loading,
  error,
  count,
  onLoad,
  onRetry,
  endText = '没有更多了',
}: InfiniteLoaderProps) {
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const loadRef = useRef(onLoad)
  loadRef.current = onLoad

  const canObserve = hasMore && !loading && !error

  useEffect(() => {
    const el = sentinelRef.current
    if (!el || !canObserve) return
    const root =
      (el.closest('.scroll-area') as Element | null) ||
      (el.closest('[class*="scroll"]') as Element | null) ||
      null
    // 每个 observer 生命周期内最多自动触发一次：
    // loading 开始会 cleanup 掉本 observer，加载结束后建新实例，自然允许下一页。
    let fired = false
    const io = new IntersectionObserver(
      (entries) => {
        if (fired) return
        if (!entries.some((e) => e.isIntersecting)) return
        fired = true
        loadRef.current()
      },
      { root, rootMargin: '500px 0px', threshold: 0 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [canObserve])

  if (count === 0) return null

  if (error) {
    return (
      <div className={css.wrap}>
        <span className={css.errText}>加载失败</span>
        <button type="button" className={css.retryBtn} onClick={() => (onRetry ?? onLoad)()}>
          重试
        </button>
      </div>
    )
  }

  if (loading) {
    return (
      <div className={css.wrap}>
        <span className={css.spinner} aria-hidden />
        <span>加载中…</span>
      </div>
    )
  }

  if (!hasMore) {
    return endText ? <p className={css.end}>{endText}</p> : null
  }

  // 待加载：放一个有高度的哨兵，进入预加载区即触发
  return <div ref={sentinelRef} className={css.sentinel} aria-hidden />
}
