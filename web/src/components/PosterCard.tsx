import type { ReactNode } from 'react'
import css from './PosterCard.module.css'
import { gradientFromColors } from './pickBadge'

export interface PosterCardProps {
  title: string
  subtitle?: ReactNode
  /** 副标题右边贴边的补充信息（我的页历史：观看时间） */
  subRight?: string
  /** 0~1，封面底部一条细进度（我的页历史：看到第几集 / 共几集） */
  progress?: number
  /** 封面左下角一行信息（我的页预约：932万期待 / N热度） */
  foot?: string
  badge?: string
  /** 接口下发的角标渐变；仅在有值时覆盖本地截图校准配色 */
  badgeColors?: string[]
  /** 接口渐变方向（Android GradientDrawable orientation ordinal） */
  badgeOrientation?: number
  /** 接口下发的角标图标 */
  badgeIcon?: string
  /**
   * 角标配色：first=金（红果首发）/ hot=橙红（爆剧）/ fresh=青绿（新剧）
   * / kind=黑玻璃小标签（我的页「真人剧」）/ kindAi=同款再透一档（「AI剧」）
   */
  badgeKind?: 'first' | 'hot' | 'fresh' | 'server' | 'kind' | 'kindAi'
  /** 占位封面的色相（没有封面图时用渐变顶着） */
  hue?: number
  /** 真实封面地址（走内核 /api/img 代理后已经是可直连的 URL） */
  cover?: string
  /** 点卡片进详情页 */
  onClick?: () => void
  /**
   * 卡片底部的操作按钮（新剧的「立即预约 / 已预约」）。
   * active 只是换配色，点击永远回调，由调用方决定是预约还是取消。
   */
  action?: { label: string; active?: boolean; note?: string; onClick: () => void }
}

/**
 * 剧集卡片：封面 + 下方剧名/信息是一个整体，但 hover 动效只作用于封面，
 * 文字不变色、不位移、不加白底（旧版被反复吐槽的点，在地基里一次做对）。
 */
export function PosterCard({
  title,
  subtitle,
  subRight,
  progress,
  foot,
  badge,
  badgeColors,
  badgeOrientation,
  badgeIcon,
  badgeKind,
  hue = 350,
  cover,
  onClick,
  action,
}: PosterCardProps) {
  const serverBadgeGradient = gradientFromColors(badgeColors, badgeOrientation)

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
      <div
        className={foot ? `${css.cover} ${css.hasFoot}` : css.cover}
        style={{ ['--hue' as string]: hue }}
      >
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
            style={serverBadgeGradient ? { background: serverBadgeGradient } : undefined}
          >
            {badgeIcon && (
              <img className={css.badgeIcon} src={badgeIcon} alt="" draggable={false} />
            )}
            {badge}
          </span>
        )}
        {foot && (
          <span className={css.foot}>
            {foot.endsWith('热度') ? (
              // 已上线：小火苗（裁掉留白，跟搜索页热搜榜同款）
              <svg viewBox="3.3 1.1 9.7 12.2" width="8.5" height="10.6" aria-hidden="true">
                <path
                  d="M8.5 1.6c2.5 2.3 3.4 4.1 3.4 6.1a3.6 3.6 0 1 1-7.2 0c0-1 .3-1.9.9-2.8.1 1 .5 1.6 1 1.9-.3-2 .3-3.4 1.9-5.2Z"
                  fill="currentColor"
                />
              </svg>
            ) : (
              // 待上线：小日历 + 对勾（跟搜索页预约榜同款）
              <svg viewBox="0 0 16 16" width="9" height="9" aria-hidden="true">
                <rect x="1.1" y="3.6" width="13.8" height="11.4" rx="3.4" fill="currentColor" />
                <path
                  d="M5.1 1.3v2.9M10.9 1.3v2.9"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
                <path
                  d="M4.6 9.2l2.15 2.05 4.35-4.25"
                  fill="none"
                  stroke="#17171d"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
            {foot}
          </span>
        )}
        {typeof progress === 'number' && progress > 0 && (
          <i className={css.track}>
            <i className={css.bar} style={{ width: `${Math.min(100, progress * 100)}%` }} />
          </i>
        )}
      </div>
      <div className={css.meta}>
        <p className={css.title}>{title}</p>
        {(subtitle || subRight) && (
          <p className={css.subtitle}>
            {subtitle && <span className={css.subText}>{subtitle}</span>}
            {subRight && <span className={css.when}>{subRight}</span>}
          </p>
        )}
        {action && (
          <button
            className={action.active ? `${css.reserve} ${css.reserveOn}` : css.reserve}
            onClick={(e) => {
              // 卡片本身是进详情，这里必须拦住
              e.stopPropagation()
              action.onClick()
            }}
          >
            <b>{action.label}</b>
            {action.note && <i>{action.note}</i>}
          </button>
        )}
      </div>
    </div>
  )
}
