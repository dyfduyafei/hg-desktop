import css from './PosterCard.module.css'

export interface PosterCardProps {
  title: string
  subtitle?: string
  badge?: string
  /** 占位封面的色相（接真实数据后由封面图替换） */
  hue?: number
}

/**
 * 剧集卡片：封面 + 下方剧名/信息是一个整体，但 hover 动效只作用于封面，
 * 文字不变色、不位移、不加白底（旧版被反复吐槽的点，在地基里一次做对）。
 */
export function PosterCard({ title, subtitle, badge, hue = 350 }: PosterCardProps) {
  return (
    <div className={css.card}>
      <div className={css.cover} style={{ ['--hue' as string]: hue }}>
        {badge && <span className={css.badge}>{badge}</span>}
        <span className={css.fakeTitle}>{title}</span>
      </div>
      <div className={css.meta}>
        <p className={css.title}>{title}</p>
        {subtitle && <p className={css.subtitle}>{subtitle}</p>}
      </div>
    </div>
  )
}
