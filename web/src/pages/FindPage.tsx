import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { pickBadge } from '../components/pickBadge'
import { PosterCard } from '../components/PosterCard'
import { PosterGridSkeleton } from '../components/PosterGridSkeleton'
import { InfiniteLoader } from '../components/InfiniteLoader'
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

/** 21631202 -> 2163万；接口若已给「5946万」这类文案则只去掉末尾“热度”。 */
function formatHeat(value?: string | number): string {
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return ''
    if (/[万亿]/.test(text)) return text.replace(/热度$/, '').trim()
    value = Number(text)
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return ''
  if (value >= 1e8) return `${(value / 1e8).toFixed(1).replace(/\.0$/, '')}亿`
  if (value >= 1e4) return `${Math.round(value / 1e4)}万`
  return String(Math.round(value))
}

/** 折叠吸顶条按筛选行顺序拼出当前组合，例如「全部体裁 · 都市、反转 · 推荐」。 */
function filterSummary(rows: FilterRow[], sel: Record<string, string[]>): string {
  return rows
    .map((row) => {
      const values = sel[row.key] || []
      const names = values
        .map((v) => row.options.find((o) => o.value === v)?.name)
        .filter((name): name is string => Boolean(name))
      if (names.length > 0) return names.join('、')
      // 官方顶栏排序默认文案是「推荐」，接口行名是「全部推荐」。
      if (row.key === 'sort') return '推荐'
      return row.name
    })
    .join(' · ')
}

type ActiveFilter = {
  key: string
  value: string
  label: string
  dimension: string
}

function collectActiveFilters(rows: FilterRow[], sel: Record<string, string[]>): ActiveFilter[] {
  const out: ActiveFilter[] = []
  for (const row of rows) {
    const dimension = row.name.replace(/^全部/, '')
    for (const value of sel[row.key] || []) {
      const label = row.options.find((o) => o.value === value)?.name
      if (label) out.push({ key: row.key, value, label, dimension })
    }
  }
  return out
}

function defaultSummary(rows: FilterRow[]): string {
  const labels = ['genre', 'category_dim_theme', 'sort'].map((key) => {
    const row = rows.find((r) => r.key === key)
    if (!row) return ''
    if (key === 'category_dim_theme') return '全部分类'
    if (key === 'sort') return '推荐'
    return row.name
  })
  return labels.filter(Boolean).join(' · ') || '全部剧集'
}

function HeatGlyph() {
  return (
    <svg viewBox="3.3 1.1 9.7 12.2" width="9" height="11" aria-hidden="true">
      <path
        d="M8.5 1.6c2.5 2.3 3.4 4.1 3.4 6.1a3.6 3.6 0 1 1-7.2 0c0-1 .3-1.9.9-2.8.1 1 .5 1.6 1 1.9-.3-2 .3-3.4 1.9-5.2Z"
        fill="currentColor"
      />
    </svg>
  )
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
  const [moreError, setMoreError] = useState('')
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
    const reset = next === 'reset'
    setLoading(true)
    if (reset) {
      setError('')
      setMoreError('')
    } else {
      setMoreError('')
    }
    try {
      const page = await api.theaterFilter(s, reset ? '' : cur)
      if (mine !== seq.current) return
      setItems((prev) => mergeList(prev, page.items ?? [], reset))
      setCursor(page.cursor ?? '')
      setHasMore(Boolean(page.has_more) && Boolean(page.cursor))
    } catch (e) {
      if (mine !== seq.current) return
      const msg = e instanceof Error ? e.message : String(e)
      if (reset) setError(msg)
      else setMoreError(msg)
    } finally {
      if (mine === seq.current) setLoading(false)
    }
  }, [])

  // 条件变化后防抖查询，避免连点反复打上游
  useEffect(() => {
    const t = window.setTimeout(() => void load(sel, 'reset', ''), 320)
    return () => window.clearTimeout(t)
  }, [sel, load, refreshNonce])

  // 往下滚自动收起条件，回到顶部再展开（带时间锁防抖）；分页由底部哨兵处理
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
  }

  const collapsePanel = () => {
    foldLock.current = Date.now()
    setFolded(true)
  }

  const expandPanel = () => {
    foldLock.current = Date.now() + 700
    setFolded(false)
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    })
  }

  const removeFilter = (key: string, value: string) => {
    setSel((prev) => {
      const cur = prev[key] || []
      return { ...prev, [key]: cur.filter((v) => v !== value) }
    })
  }

  const loadMore = () => {
    if (loading || !hasMore || !cursor) return
    void load(sel, 'more', cursor)
  }

  const pick = (key: string, value: string) => {
    setSel((prev) => {
      const cur = prev[key] || []
      if (SINGLE.has(key)) return { ...prev, [key]: cur.includes(value) ? [] : [value] }
      return { ...prev, [key]: cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value] }
    })
  }

  const activeCount = Object.values(sel).reduce((n, v) => n + v.length, 0)
  const activeChips = rows.length > 0 ? collectActiveFilters(rows, sel) : []
  const summary = rows.length > 0 ? filterSummary(rows, sel) : ''
  const placeholderSummary = rows.length > 0 ? defaultSummary(rows) : '全部剧集'

  return (
    <div className={base.page}>
      <div className={`${base.scroll} scroll-area`} ref={scrollRef} onScroll={onScroll}>
        <div className={css.top}>
          <h1 className={base.title}>筛选</h1>
          {!folded && (
            <button className={css.fold} onClick={collapsePanel}>
              收起
              <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden>
                <path
                  d="m6 15 6-6 6 6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
        </div>

        {folded ? (
          <div className={css.brief}>
            <span className={css.briefIcon} aria-hidden>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M4 6h16l-6.1 6.8v4.7L10.1 19v-6.2L4 6Z" strokeLinejoin="round" />
              </svg>
            </span>

            <div className={css.briefChips} title={activeCount > 0 ? summary : placeholderSummary}>
              {activeChips.length > 0 ? (
                activeChips.map((item) => (
                  <span className={css.activeChip} key={`${item.key}-${item.value}`}>
                    <span>{item.label}</span>
                    <button
                      type="button"
                      aria-label={`移除${item.dimension}${item.label}`}
                      onClick={() => removeFilter(item.key, item.value)}
                    >
                      ×
                    </button>
                  </span>
                ))
              ) : (
                <span className={css.placeholder}>{placeholderSummary}</span>
              )}
            </div>

            {activeCount > 0 && (
              <button className={css.reset} onClick={() => setSel({})}>
                清空
              </button>
            )}
            <button className={css.briefToggle} onClick={expandPanel}>
              展开
              {activeCount > 0 && <i className={css.count}>{activeCount}</i>}
              <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden>
                <path
                  d="m6 9 6 6 6-6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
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
              const badge = pickBadge(it, { hotAt: 20_000_000 })
              const heat = formatHeat(it.heat) || formatHeat(it.heat_text)
              const season = it.season_text?.trim()
              const category = (it.categories ?? []).find(Boolean)
              const segments: ReactNode[] = []

              if (season) segments.push(season)
              if (heat) {
                segments.push(
                  <span className={css.heat} key="heat">
                    <HeatGlyph />
                    {heat}
                  </span>,
                )
              }
              if (category) segments.push(category)

              const subtitle = segments.length
                ? segments.map((segment, idx) => (
                    <Fragment key={idx}>
                      {idx > 0 && <i className={css.metaDot}>·</i>}
                      {segment}
                    </Fragment>
                  ))
                : undefined

              return (
                <PosterCard
                  key={`${sid ?? it.title}-${i}`}
                  title={it.title}
                  subtitle={subtitle}
                  badge={badge?.text}
                  badgeKind={badge?.kind}
                  badgeColors={badge?.colors}
                  badgeOrientation={badge?.orientation}
                  badgeIcon={badge?.icon}
                  cover={img(it.cover_url)}
                  hue={(i * 31 + 340) % 360}
                  onClick={() => sid && navigate(`/series/${sid}`)}
                />
              )
            })}
          </div>
        )}

        {!loading && !error && items.length === 0 && <p className={base.more}>没有符合条件的剧</p>}

        <InfiniteLoader
          count={items.length}
          hasMore={hasMore}
          loading={loading}
          error={items.length > 0 ? moreError : ''}
          onLoad={loadMore}
        />
      </div>
    </div>
  )
}
