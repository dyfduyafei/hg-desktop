/**
 * 推荐流顶部分组定义。
 *
 * - 推荐 / 真人剧 / 漫剧 走书城沉浸式 feed（/api/discover 的频道 tab）；
 * - AI剧 没有独立 feed 频道，走片库筛选 genre=ai_series（同为剧级分页，播放链路一致）。
 *
 * 顺序与启停由 feedGroupConfig 持久化，这里只描述“有哪些分组、怎么取数”。
 */

export type FeedGroupKey = 'recommend' | 'live' | 'comic' | 'ai'

export interface FeedGroupDef {
  key: FeedGroupKey
  label: string
  kind: 'discover' | 'filter'
  /** discover 频道名（空串为默认推荐） */
  channel?: string
  /** 片库筛选体裁（filter 模式） */
  genre?: string
}

export const FEED_GROUPS: FeedGroupDef[] = [
  { key: 'recommend', label: '推荐', kind: 'discover', channel: '' },
  { key: 'live', label: '真人剧', kind: 'discover', channel: '真人剧' },
  { key: 'comic', label: '漫剧', kind: 'discover', channel: '漫剧' },
  { key: 'ai', label: 'AI剧', kind: 'filter', genre: 'ai_series' },
]

export const DEFAULT_FEED_GROUP_ORDER: FeedGroupKey[] = FEED_GROUPS.map((g) => g.key)

export const FEED_GROUP_LABELS: Record<FeedGroupKey, string> = FEED_GROUPS.reduce(
  (acc, g) => {
    acc[g.key] = g.label
    return acc
  },
  {} as Record<FeedGroupKey, string>,
)

export function findFeedGroup(key: string | null | undefined): FeedGroupDef {
  return FEED_GROUPS.find((g) => g.key === key) ?? FEED_GROUPS[0]
}
