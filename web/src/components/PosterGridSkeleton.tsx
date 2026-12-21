import css from './Skeleton.module.css'

/**
 * 海报网格首次加载骨架：列宽/间距/封面比例/标题行距与 PosterCard 对齐，
 * 避免列表页首屏只剩一行孤悬的「加载中…」。加载更多仍用底部文案，不用它。
 */
export function PosterGridSkeleton({ count = 18 }: { count?: number }) {
  return (
    <div className={css.grid} role="status" aria-busy="true" aria-label="加载中">
      {Array.from({ length: count }).map((_, i) => (
        <div className={css.card} key={i} aria-hidden>
          <i className={`${css.shine} ${css.cover}`} />
          <div className={css.meta}>
            <i className={`${css.shine} ${css.title}`} />
            <i className={`${css.shine} ${css.sub}`} />
          </div>
        </div>
      ))}
    </div>
  )
}
