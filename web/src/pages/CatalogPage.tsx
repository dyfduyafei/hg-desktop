import { useCallback, useEffect, useRef, useState } from 'react'
import { pickBadge } from '../components/pickBadge'
import { PosterCard } from '../components/PosterCard'
import { PosterGridSkeleton } from '../components/PosterGridSkeleton'
import { InfiniteLoader } from '../components/InfiniteLoader'
import { useRefreshNonce } from '../app/navStore'
import { navigate } from '../app/router'
import { api, img, type ListItem, type Paged } from '../api'
import css from './pages.module.css'

interface CatalogPageProps {
  /** 缓存分组，用于订阅“点当前导航”的刷新信号 */
  group: string
  title: string
  desc?: string
  chips?: string[]
}

/** 这一组页面各自对接内核的哪个列表接口 */
const LOADERS: Record<string, (cursor: string) => Promise<Paged<ListItem>>> = {
  discover: (cursor) => api.discover(cursor),
  rank: (cursor) => api.rank('', '', cursor),
  new: (cursor) => api.newest(cursor),
}

function subtitleOf(it: ListItem) {
  if (typeof it.rank === 'number' && it.rank > 0) return `第 ${it.rank} 名`
  if (it.episode_count) return `共 ${it.episode_count} 集`
  return it.categories?.[0] ?? ''
}

const sidOf = (it: ListItem) => String(it.series_id ?? it.id ?? '')

/** 通用目录页：标题 + 筛选行 + 真实海报网格（内核数据 + 封面代理） */
export function CatalogPage({ group, title, desc, chips }: CatalogPageProps) {
  const refreshNonce = useRefreshNonce(group)
  const loader = LOADERS[group]

  const [items, setItems] = useState<ListItem[]>([])
  const [cursor, setCursor] = useState('')
  const [hasMore, setHasMore] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const load = useCallback(
    async (nextCursor: string, replace: boolean) => {
      if (!loader) return
      setLoading(true)
      setError('')
      try {
        const page = await loader(nextCursor)
        const list = page.items ?? []
        setItems((prev) => {
          if (replace) return list
          const seen = new Set(prev.map(sidOf).filter(Boolean))
          return [...prev, ...list.filter((it) => !seen.has(sidOf(it)))]
        })
        setCursor(page.cursor ?? '')
        setHasMore(Boolean(page.has_more) && Boolean(page.cursor))
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setLoading(false)
      }
    },
    [loader],
  )

  // 首次进入 / 点当前导航刷新：重拉第一页
  useEffect(() => {
    if (!loader) return
    setItems([])
    setCursor('')
    setHasMore(true)
    void load('', true)
  }, [loader, refreshNonce, load])

  // 触底续拉由底部 <InfiniteLoader> 哨兵统一处理（IntersectionObserver）

  return (
    <div className={css.page}>
      <div className={`${css.scroll} scroll-area`} ref={scrollRef}>
        <div className={css.head}>
          <h1 className={css.title}>{title}</h1>
          {desc && <p className={css.desc}>{desc}</p>}
        </div>

        {chips && chips.length > 0 && (
          <div className={css.chips}>
            {chips.map((c, i) => (
              <button key={c} className={`${css.chip} ${i === 0 ? css.chipOn : ''}`}>
                {c}
              </button>
            ))}
          </div>
        )}

        {error && items.length === 0 ? (
          <div className={css.state}>
            <p className={css.stateText}>列表没拉下来：{error}</p>
            <button className={css.stateBtn} onClick={() => void load('', true)}>
              重试
            </button>
          </div>
        ) : loading && items.length === 0 ? (
          <PosterGridSkeleton />
        ) : items.length === 0 && !loading ? (
          <div className={css.state}>
            <p className={css.stateText}>还没有内容</p>
          </div>
        ) : (
          <div className={css.grid}>
            {items.map((it, i) => {
              const badge = pickBadge(it)
              return (
                <PosterCard
                  key={`${sidOf(it) || it.title}-${i}`}
                  title={it.title}
                  subtitle={subtitleOf(it)}
                  badge={badge?.text}
                  badgeKind={badge?.kind}
                  badgeColors={badge?.colors}
                  badgeOrientation={badge?.orientation}
                  badgeIcon={badge?.icon}
                  cover={img(it.cover_url)}
                  hue={(i * 31 + 340) % 360}
                  onClick={() => {
                    const sid = it.series_id ?? it.id
                    if (sid) navigate(`/series/${sid}`)
                  }}
                />
              )
            })}
          </div>
        )}

        <InfiniteLoader
          count={items.length}
          hasMore={hasMore}
          loading={loading}
          error={items.length > 0 ? error : ''}
          onLoad={() => void load(cursor, false)}
        />
      </div>
    </div>
  )
}
