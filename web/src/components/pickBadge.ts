/**
 * 封面角标文案，照旧工程的 pickBadge：
 * 上游给的标签优先（红果首发 / 爆剧 / 新剧），没有标签再按热度和上架时间推断。
 */
export type BadgeKind = 'first' | 'hot' | 'fresh'

export type Badge = { text: string; kind: BadgeKind }

type BadgeSource = {
  labels?: string[]
  heat?: number | string
  publish_at?: string
  online?: boolean
}

export function pickBadge(
  it: BadgeSource,
  opts: { hotAt?: number; alwaysFresh?: boolean } = {},
): Badge | undefined {
  const hit = (it.labels ?? []).find((x) => /红果首发|爆剧|新剧/.test(x))
  if (hit) {
    if (hit.includes('首发')) return { text: '红果首发', kind: 'first' }
    if (hit.includes('爆')) return { text: '爆剧', kind: 'hot' }
    return { text: '新剧', kind: 'fresh' }
  }
  const heat = typeof it.heat === 'number' ? it.heat : 0
  if (opts.hotAt && heat >= opts.hotAt) return { text: '爆剧', kind: 'hot' }
  if (opts.alwaysFresh) return { text: '新剧', kind: 'fresh' }
  const t = it.publish_at ? Date.parse(it.publish_at) : NaN
  if (!Number.isNaN(t) && Date.now() - t < 3 * 86400e3) return { text: '新剧', kind: 'fresh' }
  return undefined
}
