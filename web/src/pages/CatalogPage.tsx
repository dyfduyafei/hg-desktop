import { useCallback, useEffect, useRef, useState } from 'react'
import { pickBadge } from '../components/pickBadge'
import { PosterCard } from '../components/PosterCard'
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
        setItems((prev) => (replace ? list : [...prev, ...list]))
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

  // 触底续拉
  const onScroll = () => {
    const el = scrollRef.current
    if (!el || loading || !hasMore || !loader) return
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 400) void load(cursor, false)
  }

  return (
    <div className={css.page}>
      <div className={`${css.scroll} scroll-area`} ref={scrollRef} onScroll={onScroll}>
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

        {error ? (
          <div className={css.state}>
            <p className={css.stateText}>列表没拉下来：{error}</p>
            <button className={css.stateBtn} onClick={() => void load('', true)}>
              重试
            </button>
          </div>
        ) : items.length === 0 && !loading ? (
          <div className={css.state}>
            <p className={css.stateText}>还没有内容</p>
          </div>
        ) : (
          <div className={css.grid}>
            {items.map((it, i) => (
              <PosterCard
                key={`${it.series_id ?? it.id ?? it.title}-${i}`}
                title={it.title}
                subtitle={subtitleOf(it)}
                badge={pickBadge(it)?.text}
                badgeKind={pickBadge(it)?.kind}
                cover={img(it.cover_url)}
                hue={(i * 31 + 340) % 360}
                onClick={() => {
                  const sid = it.series_id ?? it.id
                  if (sid) navigate(`/series/${sid}`)
                }}
              />
            ))}
          </div>
        )}

        {loading && <p className={css.more}>加载中…</p>}
        {!loading && !hasMore && items.length > 0 && <p className={css.more}>没有更多了</p>}
      </div>
    </div>
  )
}
