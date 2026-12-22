/**
 * 剧名/封面角标选择：
 * 优先使用上游 tag_text/tag_style/labels（红果首发 / 爆剧 / 新剧 / 预告…），
 * 没有明确标签时再按热度和上架时间推断。
 */
export type BadgeKind = 'first' | 'hot' | 'fresh' | 'server'

export type ServerBadgeStyle = {
  background_colors?: string[]
  dark_background_colors?: string[]
  orientation?: number
  position?: number
  icon_url?: string
  dark_icon_url?: string
}

export type Badge = {
  text: string
  kind: BadgeKind
  /** 上游给出的渐变色；存在时优先于本地分类配色 */
  colors?: string[]
  /** Android GradientDrawable.Orientation 的 ordinal：0 上→下 … 6 左→右 … 7 左上→右下 */
  orientation?: number
  icon?: string
}

type BadgeSource = {
  labels?: string[]
  tag_text?: string
  tag_colors?: string[]
  tag_style?: ServerBadgeStyle
  heat?: number | string
  publish_at?: string
  created_at?: string
  online?: boolean
}

const BADGE_RE = /红果首发|首发|爆剧|爆款|新剧/

function classify(text: string): BadgeKind | undefined {
  if (text.includes('首发')) return 'first'
  if (text.includes('爆')) return 'hot'
  if (text.includes('新剧')) return 'fresh'
  return undefined
}

function cleanColors(colors?: string[] | null): string[] | undefined {
  const list = colors?.map((c) => c?.trim()).filter(Boolean) as string[] | undefined
  return list && list.length > 0 ? list : undefined
}

function serverBadge(it: BadgeSource, text: string): Badge | undefined {
  const style = it.tag_style
  const colors =
    cleanColors(it.tag_colors) ??
    cleanColors(style?.dark_background_colors) ??
    cleanColors(style?.background_colors)
  const icon = style?.icon_url?.trim() || style?.dark_icon_url?.trim()
  const kind = classify(text) ?? 'server'

  // 接口没有给颜色/图标时，不把任意 tag_text 当封面营销角标，避免误用默认红渐变。
  if (!colors && !icon && kind === 'server') return undefined

  return {
    text,
    kind,
    colors,
    orientation: typeof style?.orientation === 'number' ? style.orientation : undefined,
    icon,
  }
}

const DEFAULT_FRESH_WINDOW_DAYS = 7

function freshByDate(it: BadgeSource, windowDays: number): Badge | undefined {
  if (it.online === false) return undefined
  const publishedAt = it.publish_at ?? it.created_at
  const t = publishedAt ? Date.parse(publishedAt) : NaN
  if (Number.isNaN(t)) return undefined
  // 未来上线时间属于预约，不按“新剧”兜底；只兜底已上线且在窗口内的剧。
  if (t > Date.now()) return undefined
  if (Date.now() - t <= windowDays * 86400e3) {
    return { text: '新剧', kind: 'fresh' }
  }
  return undefined
}

function resolveBadge(
  it: BadgeSource,
  opts: {
    hotAt?: number
    alwaysFresh?: boolean
    /** 是否允许“上线 N 天内显示新剧”的时间兜底，默认允许。 */
    dateFallback?: boolean
    freshWindowDays?: number
  } = {},
): Badge | undefined {
  const tagText = it.tag_text?.trim()
  if (tagText) {
    const explicit = serverBadge(it, tagText)
    if (explicit) return explicit

    if (BADGE_RE.test(tagText)) {
      const kind = classify(tagText)
      if (kind) {
        // 没有接口样式时沿用截图校准的短文案（“爆款新剧”本地归一为“爆剧”）。
        const text =
          kind === 'first' ? '红果首发' : kind === 'hot' ? '爆剧' : '新剧'
        return { text, kind }
      }
      return { text: tagText, kind: 'server' }
    }
  }

  const labelHit = (it.labels ?? []).find((x) => BADGE_RE.test(x))
  if (labelHit) {
    const kind = classify(labelHit)
    if (kind) {
      const text = kind === 'first' ? '红果首发' : kind === 'hot' ? '爆剧' : '新剧'
      return { text, kind }
    }
  }

  const heat = Number(it.heat) || 0
  if (opts.hotAt && heat >= opts.hotAt) return { text: '爆剧', kind: 'hot' }
  if (opts.alwaysFresh) return { text: '新剧', kind: 'fresh' }

  if (opts.dateFallback === false) return undefined
  return freshByDate(it, opts.freshWindowDays ?? DEFAULT_FRESH_WINDOW_DAYS)
}

export function pickBadge(
  it: BadgeSource,
  opts: Parameters<typeof resolveBadge>[1] & {
    /** 页面本身已经表达“新剧”时，连接口/时间推断出的纯新剧角标也隐藏。 */
    suppressFresh?: boolean
  } = {},
): Badge | undefined {
  const badge = resolveBadge(it, opts)
  if (opts.suppressFresh && badge?.kind === 'fresh') return undefined
  return badge
}

const ANDROID_GRADIENT_ANGLE: Record<number, number> = {
  0: 180, // TOP_BOTTOM
  1: 225, // TR_BL
  2: 270, // RIGHT_LEFT
  3: 315, // BR_TL
  4: 0, // BOTTOM_TOP
  5: 45, // BL_TR
  6: 90, // LEFT_RIGHT
  7: 135, // TL_BR
}

/** 上游颜色数组转 CSS 渐变；没有有效色值时返回 undefined，交给截图校准的本地样式兜底。 */
export function gradientFromColors(
  colors?: string[] | null,
  orientation?: number,
): string | undefined {
  const list = cleanColors(colors)
  if (!list) return undefined
  const angle =
    typeof orientation === 'number' && ANDROID_GRADIENT_ANGLE[orientation] !== undefined
      ? ANDROID_GRADIENT_ANGLE[orientation]
      : 90
  return `linear-gradient(${angle}deg, ${list.join(', ')})`
}

export function badgeGradient(badge?: Badge): string | undefined {
  return gradientFromColors(badge?.colors, badge?.orientation)
}

type RecStyleLike = {
  background_colors?: string[]
  dark_background_colors?: string[]
  background_color?: string
  dark_background_color?: string
  background_transparency?: string
  dark_background_transparency?: string
  text_color?: string
  dark_text_color?: string
  text_transparency?: string
  dark_text_transparency?: string
  orientation?: number
}

function alphaValue(raw?: string): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined
  const n = Number(raw)
  if (!Number.isFinite(n)) return undefined
  return n > 1 ? Math.max(0, Math.min(1, n / 100)) : Math.max(0, Math.min(1, n))
}

export function withAlpha(color: string | undefined, alphaRaw?: string): string | undefined {
  const value = color?.trim()
  if (!value) return undefined
  const alpha = alphaValue(alphaRaw)
  if (alpha === undefined || !/^#[0-9a-fA-F]{6}$/.test(value)) return value
  const a = Math.round(alpha * 255)
    .toString(16)
    .padStart(2, '0')
  return `${value}${a}`
}

/** 热度/榜单胶囊背景：优先多色渐变，其次单色 + 透明度。 */
export function recStyleBackground(style?: RecStyleLike): string | undefined {
  if (!style) return undefined
  const gradient =
    gradientFromColors(style.dark_background_colors, style.orientation) ??
    gradientFromColors(style.background_colors, style.orientation)
  if (gradient) return gradient

  if (style.dark_background_color) {
    return withAlpha(style.dark_background_color, style.dark_background_transparency)
  }
  return withAlpha(style.background_color, style.background_transparency)
}

/** 热度/榜单胶囊文字色；透明度字段单独下发时合成 8 位 HEX。 */
export function recStyleForeground(style?: RecStyleLike): string | undefined {
  if (!style) return undefined
  if (style.dark_text_color) {
    return withAlpha(style.dark_text_color, style.dark_text_transparency)
  }
  return withAlpha(style.text_color, style.text_transparency)
}
