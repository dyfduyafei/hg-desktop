import { useCallback, useEffect, useRef, useState } from 'react'
import { navigate, useRoute } from '../app/router'
import { api, img, type ListItem } from '../api'
import { PosterCard } from '../components/PosterCard'
import { PosterGridSkeleton } from '../components/PosterGridSkeleton'
import { InfiniteLoader } from '../components/InfiniteLoader'
import css from './pages.module.css'

const sidOf = (it: ListItem) => String(it.series_id ?? it.id ?? '')

// 上游搜索 offset 翻页在缺会话上下文时会反复返回首屏重复数据，
// 这里做前端熔断：连续低新增页或总页数超上限就停止自动续页，避免请求风暴。
const MAX_PAGES = 30
const STALL_LIMIT = 3

/**
 * 搜索结果页：/search?q=关键词。
 * 顶栏搜索框回车后落到这里；换关键词按 q 重新拉，触底续页。
 */
export function SearchPage() {
  const route = useRoute()
  const q = route.query.get('q') ?? ''

  const [items, setItems] = useState<ListItem[]>([])
  const [cursor, setCursor] = useState('')
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')

  const seenRef = useRef<Set<string>>(new Set())
  const stallRef = useRef(0)
  const pageCountRef = useRef(0)

  const load = useCallback(async (kw: string, next: string, replace: boolean) => {
    if (!kw) {
      setItems([])
      return
    }
    setLoading(true)
    try {
      const page = await api.search(kw, next)
      const list = page.items ?? []

      if (replace) {
        const seen = new Set<string>()
        list.forEach((it) => {
          const id = sidOf(it)
          if (id) seen.add(id)
        })
        seenRef.current = seen
        stallRef.current = 0
        pageCountRef.current = 1
        setItems(list)
      } else {
        pageCountRef.current += 1
        const fresh = list.filter((it) => {
          const id = sidOf(it)
          if (!id) return true
          if (seenRef.current.has(id)) return false
          seenRef.current.add(id)
          return true
        })
        if (fresh.length === 0 || fresh.length < Math.max(3, Math.ceil(list.length * 0.34))) {
          stallRef.current += 1
        } else {
          stallRef.current = 0
        }
        setItems((prev) => {
          const exist = new Set(prev.map(sidOf).filter(Boolean))
          return [...prev, ...fresh.filter((it) => !exist.has(sidOf(it)))]
        })
      }

      const stalled =
        !replace &&
        (stallRef.current >= STALL_LIMIT || pageCountRef.current >= MAX_PAGES)
      if (stalled) {
        setCursor('')
        setHasMore(false)
      } else {
        setCursor(page.cursor ?? '')
        setHasMore(Boolean(page.has_more) && Boolean(page.cursor))
      }
      setErr('')
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    seenRef.current = new Set()
    stallRef.current = 0
    pageCountRef.current = 0
    setItems([])
    setCursor('')
    setHasMore(false)
    void load(q, '', true)
  }, [q, load])

  return (
    <div className={css.page}>
      <div className={`${css.scroll} scroll-area`}>
        <div className={css.head}>
          <h1 className={css.title}>
            {q ? `“${q}” 的结果` : '搜索'}
          </h1>
          <p className={css.desc}>{q ? `共 ${items.length} 部` : '在顶栏输入剧名、演员或话题'}</p>
        </div>

        {err && items.length === 0 ? (
          <div className={css.state}>
            <p className={css.stateText}>搜索失败：{err}</p>
            <button className={css.stateBtn} onClick={() => void load(q, '', true)}>
              重试
            </button>
          </div>
        ) : loading && items.length === 0 && q ? (
          <PosterGridSkeleton />
        ) : items.length === 0 && !loading ? (
          <p className={css.more}>{q ? '没有找到相关短剧，换个词试试' : ''}</p>
        ) : (
          <div className={css.grid}>
            {items.map((it, i) => (
              <PosterCard
                key={`${sidOf(it) || it.title}-${i}`}
                title={it.title}
                subtitle={it.episode_count ? `全${it.episode_count}集` : undefined}
                cover={img(it.cover_url)}
                hue={(i * 29 + 320) % 360}
                onClick={() => {
                  const sid = it.series_id ?? it.id
                  if (sid) navigate(`/series/${sid}`)
                }}
              />
            ))}
          </div>
        )}

        <InfiniteLoader
          count={items.length}
          hasMore={hasMore}
          loading={loading}
          error={items.length > 0 ? err : ''}
          onLoad={() => void load(q, cursor, false)}
          endText="没有更多结果了"
        />
      </div>
    </div>
  )
}
