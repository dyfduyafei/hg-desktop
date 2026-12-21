import { useCallback, useEffect, useRef, useState } from 'react'
import { pickBadge } from '../components/pickBadge'
import { PosterCard } from '../components/PosterCard'
import { PosterGridSkeleton } from '../components/PosterGridSkeleton'
import { navigate } from '../app/router'
import { useRefreshNonce } from '../app/navStore'
import { api, img, type FilterRow, type ListItem } from '../api'
import base from './pages.module.css'
import css from './FindPage.module.css'

/** 单选维度：点新的就替换，再点一次取消 */
const SINGLE = new Set(['genre', 'sort', 'gender', 'online_time', 'content_type', 'update_status'])

/** 行的顺序跟官方手机端一致（行名就是行首那颗「全部XX」） */
const ORDER = [
  'genre',
  'category_dim_theme',
  'category_dim_role',
  'category_dim_epoch',
  'sort',
  'gender',
  'online_time',
]

/** 合并分页，按 id 去重（上游翻页偶尔重复吐同一条） */
function mergeList(prev: ListItem[], page: ListItem[], reset: boolean) {
  const out = reset ? [] : prev.slice()
  const seen = new Set(out.map((i) => i.series_id ?? i.id))
  for (const it of page) {
    const key = it.series_id ?? it.id
    if (key && seen.has(key)) continue
    if (key) seen.add(key)
    out.push(it)
  }
  return out
}

export function FindPage() {
  const refreshNonce = useRefreshNonce('find')
  const [rows, setRows] = useState<FilterRow[]>([])
  const [sel, setSel] = useState<Record<string, string[]>>({})
  const [items, setItems] = useState<ListItem[]>([])
  const [cursor, setCursor] = useState('')
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [folded, setFolded] = useState(false)

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const seq = useRef(0)

  // 条件面板：进页面拉一次
  useEffect(() => {
    void (async () => {
      try {
        const res = await api.theaterFilters()
        const pool = new Map((res.rows || []).map((r) => [r.key, r]))
        const out: FilterRow[] = []
        for (const key of ORDER) {
          const row = pool.get(key)
          if (row) {
            out.push(row)
            pool.delete(key)
          }
        }
        setRows(out.concat([...pool.values()]))
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    })()
  }, [])

  const load = useCallback(async (s: Record<string, string[]>, next: 'reset' | 'more', cur: string) => {
    const mine = ++seq.current
    setLoading(true)
    setError('')
    try {
      const page = await api.theaterFilter(s, next === 'reset' ? '' : cur)
      if (mine !== seq.current) return
      setItems((prev) => mergeList(prev, page.items ?? [], next === 'reset'))
      setCursor(page.cursor ?? '')
      setHasMore(Boolean(page.has_more))
    } catch (e) {
      if (mine === seq.current) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (mine === seq.current) setLoading(false)
    }
  }, [])

  // 条件变化后防抖查询，避免连点反复打上游
  useEffect(() => {
    const t = window.setTimeout(() => void load(sel, 'reset', ''), 320)
    return () => window.clearTimeout(t)
  }, [sel, load, refreshNonce])

  // 往下滚自动收起条件，回到顶部再展开（带时间锁防抖）
  const foldLock = useRef(0)
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    const now = Date.now()
    if (now - foldLock.current < 700) return
    if (el.scrollTop > 140 && !folded) {
      foldLock.current = now
      setFolded(true)
    } else if (el.scrollTop <= 6 && folded) {
      foldLock.current = now
      setFolded(false)
    }
    if (loading || !hasMore) return
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 420) void load(sel, 'more', cursor)
  }

  const pick = (key: string, value: string) => {
    setSel((prev) => {
      const cur = prev[key] || []
      if (SINGLE.has(key)) return { ...prev, [key]: cur.includes(value) ? [] : [value] }
      return { ...prev, [key]: cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value] }
    })
  }

  const activeCount = Object.values(sel).reduce((n, v) => n + v.length, 0)

  return (
    <div className={base.page}>
      <div className={`${base.scroll} scroll-area`} ref={scrollRef} onScroll={onScroll}>
        <div className={css.top}>
          <h1 className={base.title}>筛选</h1>
          <button className={css.fold} onClick={() => setFolded((v) => !v)}>
            {folded ? '展开' : '收起'}
            <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden>
              <path d={folded ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} fill="none" stroke="currentColor" strokeWidth="2" />
            </svg>
          </button>
        </div>

        {folded ? (
          <div className={css.brief}>
            {activeCount > 0 ? `已选 ${activeCount} 项条件` : '全部剧集'}
            {activeCount > 0 && (
              <button className={css.reset} onClick={() => setSel({})}>
                清空
              </button>
            )}
          </div>
        ) : (
          <div className={css.rows}>
            {rows.map((row) => {
              const cur = sel[row.key] || []
              return (
                <div className={css.row} key={row.key}>
                  <button
                    className={cur.length ? css.nameChip : `${css.nameChip} ${css.nameChipOn}`}
                    onClick={() => setSel((prev) => ({ ...prev, [row.key]: [] }))}
                  >
                    {row.name}
                  </button>
                  {row.options.map((o) => (
                    <button
                      key={o.value}
                      className={cur.includes(o.value) ? `${css.chip} ${css.chipOn}` : css.chip}
                      onClick={() => pick(row.key, o.value)}
                    >
                      {o.name}
                    </button>
                  ))}
                </div>
              )
            })}
            {rows.length === 0 && <p className={base.more}>条件加载中…</p>}
          </div>
        )}

        {error && (
          <div className={base.state}>
            <p className={base.stateText}>筛选没拉下来：{error}</p>
            <button className={base.stateBtn} onClick={() => void load(sel, 'reset', '')}>
              重试
            </button>
          </div>
        )}

        {loading && items.length === 0 && !error && <PosterGridSkeleton />}

        {items.length > 0 && (
          <div className={base.grid}>
            {items.map((it, i) => {
              const sid = it.series_id ?? it.id
              return (
                <PosterCard
                  key={`${sid ?? it.title}-${i}`}
                  title={it.title}
                  // 剧名下面只挂题材标签，不报集数（跟新剧页一致）
                  subtitle={(it.categories ?? []).filter(Boolean).slice(0, 2).join(' · ')}
                  badge={pickBadge(it, { hotAt: 20_000_000 })?.text}
                  badgeKind={pickBadge(it, { hotAt: 20_000_000 })?.kind}
                  cover={img(it.cover_url)}
                  hue={(i * 31 + 340) % 360}
                  onClick={() => sid && navigate(`/series/${sid}`)}
                />
              )
            })}
          </div>
        )}

        {loading && items.length > 0 && <p className={base.more}>加载中…</p>}
        {!loading && !error && items.length === 0 && <p className={base.more}>没有符合条件的剧</p>}
        {!loading && items.length > 0 && (
          <p className={base.more}>
            已加载 {items.length} 条{hasMore ? '' : ' · 没有更多了'}
          </p>
        )}
      </div>
    </div>
  )
}
