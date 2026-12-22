import type { Badge } from './pickBadge'
import { badgeGradient } from './pickBadge'

/** 播放 HUD 剧名前的小角标；样式类由 Feed/Play 共享的 CSS Module 提供。 */
export function HudBadge({ badge, className }: { badge?: Badge; className: string }) {
  if (!badge) return null
  const gradient = badgeGradient(badge)
  return (
    <span
      className={className}
      data-kind={badge.kind}
      style={gradient ? { background: gradient } : undefined}
    >
      {badge.text}
    </span>
  )
}
