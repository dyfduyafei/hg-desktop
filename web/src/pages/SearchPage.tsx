import { useCallback, useEffect, useState } from 'react'
import { navigate, useRoute } from '../app/router'
import { api, img, type ListItem } from '../api'
import { PosterCard } from '../components/PosterCard'
import css from './pages.module.css'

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

  const load = useCallback(async (kw: string, next: string, replace: boolean) => {
    if (!kw) {
      setItems([])
      return
    }
    setLoading(true)
    try {
      const page = await api.search(kw, next)
      setItems((prev) => (replace ? page.items ?? [] : [...prev, ...(page.items ?? [])]))
      setCursor(page.cursor ?? '')
      setHasMore(Boolean(page.has_more) && Boolean(page.cursor))
      setErr('')
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    setItems([])
    setCursor('')
    setHasMore(false)
    void load(q, '', true)
  }, [q, load])

  return (
    <div className={css.page}>
      <div className={css.scroll}>
        <div className={css.head}>
          <h1 className={css.title}>
            {q ? `“${q}” 的结果` : '搜索'}
          </h1>
          <p className={css.desc}>{q ? `共 ${items.length} 部` : '在顶栏输入剧名、演员或话题'}</p>
        </div>

        {err ? (
          <p className={css.more}>搜索失败：{err}</p>
        ) : items.length === 0 && !loading ? (
          <p className={css.more}>{q ? '没有找到相关短剧，换个词试试' : ''}</p>
        ) : (
          <div className={css.grid}>
            {items.map((it, i) => (
              <PosterCard
                key={`${it.series_id ?? it.id ?? it.title}-${i}`}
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

        {loading && <p className={css.more}>搜索中…</p>}
        {!loading && hasMore && (
          <button className={css.moreBtn} onClick={() => void load(q, cursor, false)}>
            加载更多
          </button>
        )}
      </div>
    </div>
  )
}
