import css from './PosterCard.module.css'

export interface PosterCardProps {
  title: string
  subtitle?: string
  badge?: string
  /**
   * 角标配色：first=金（红果首发）/ hot=橙红（爆剧）/ fresh=青绿（新剧）
   * / kind=黑玻璃小标签（我的页「真人剧」）/ kindAi=同款再透一档（「AI剧」）
   */
  badgeKind?: 'first' | 'hot' | 'fresh' | 'kind' | 'kindAi'
  /** 占位封面的色相（没有封面图时用渐变顶着） */
  hue?: number
  /** 真实封面地址（走内核 /api/img 代理后已经是可直连的 URL） */
  cover?: string
  /** 点卡片进详情页 */
  onClick?: () => void
}

/**
 * 剧集卡片：封面 + 下方剧名/信息是一个整体，但 hover 动效只作用于封面，
 * 文字不变色、不位移、不加白底（旧版被反复吐槽的点，在地基里一次做对）。
 */
export function PosterCard({
  title,
  subtitle,
  badge,
  badgeKind,
  hue = 350,
  cover,
  onClick,
}: PosterCardProps) {
  return (
    <div
      className={`${css.card} ${onClick ? css.clickable : ''}`}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={(e) => {
        if (onClick && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onClick()
        }
      }}
    >
      <div className={css.cover} style={{ ['--hue' as string]: hue }}>
        {cover ? (
          <img className={css.img} src={cover} alt="" loading="lazy" draggable={false} />
        ) : (
          <span className={css.fakeTitle}>{title}</span>
        )}
        {/* 角标压在封面左上角，跟封面同一个圆角——别做成浮动胶囊 */}
        {badge && (
          // kindAi 是「kind 的黑玻璃 + 更透的底」，两层都挂上
          <span
            className={
              badgeKind === 'kindAi'
                ? `${css.badge} ${css.badge_kind} ${css.badge_kindAi}`
                : badgeKind
                  ? `${css.badge} ${css[`badge_${badgeKind}`]}`
                  : css.badge
            }
          >
            {badge}
          </span>
        )}
      </div>
      <div className={css.meta}>
        <p className={css.title}>{title}</p>
        {subtitle && <p className={css.subtitle}>{subtitle}</p>}
      </div>
    </div>
  )
}
