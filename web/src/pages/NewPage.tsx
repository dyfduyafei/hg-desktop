import { useCallback, useEffect, useRef, useState } from 'react'
import { pickBadge } from '../components/pickBadge'
import { PosterCard } from '../components/PosterCard'
import { PosterGridSkeleton } from '../components/PosterGridSkeleton'
import { InfiniteLoader } from '../components/InfiniteLoader'
import { toggleReserve, useReserved } from '../app/reserveStore'
import { navigate } from '../app/router'
import { useRefreshNonce } from '../app/navStore'
import { api, img, type ListItem } from '../api'
import base from './pages.module.css'
import css from './NewPage.module.css'

type TabKey = 'pick' | 'calendar'

const SEXES = [
  { value: '', label: '全部性别' },
  { value: '1', label: '男生' },
  { value: '0', label: '女生' },
]

const GENRES = [
  { value: '', label: '全部' },
  { value: 'short_play', label: '真人剧' },
  { value: 'comic_series', label: '漫剧' },
]

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** 日期块两行：MM-DD + 今天/明天/昨天/周几 */
function dayParts(d: string) {
  const y = Number(d.slice(0, 4))
  const m = Number(d.slice(4, 6))
  const day = Number(d.slice(6, 8))
  const dt = new Date(y, m - 1, day)
  const md = `${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  const same = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  const today = new Date()
  if (same(dt, today)) return { md, sub: '今天' }
  if (same(dt, new Date(today.getTime() + 86400000))) return { md, sub: '明天' }
  if (same(dt, new Date(today.getTime() - 86400000))) return { md, sub: '昨天' }
  return { md, sub: WEEK[dt.getDay()] }
}

/** 热度：上游多数时候直接给「382万热度」，偶尔是纯数字 */
function heatOf(it: ListItem): string {
  if (typeof it.heat === 'string' && it.heat.trim()) return it.heat.trim()
  if (typeof it.heat === 'number' && it.heat > 0) {
    const n = it.heat
    const v = n >= 1e4 ? `${(n / 1e4).toFixed(n >= 1e6 ? 0 : 1).replace(/\.0$/, '')}万` : String(n)
    return `${v}热度`
  }
  return ''
}

/** 剧名下面只挂题材标签，不报集数（集数在详情页/选集里看） */
function subtitleOf(it: ListItem) {
  const cats = (it.categories ?? []).filter(Boolean)
  return cats.slice(0, 2).join(' · ')
}

/** 合并分页，按 id 去重，避免上游 cursor 边界重复吐同一条 */
function mergeList(prev: ListItem[], page: ListItem[], reset: boolean) {
  const out = reset ? [] : prev.slice()
  const seen = new Set(out.map((it) => String(it.series_id ?? it.id ?? '')))
  for (const it of page) {
    const key = String(it.series_id ?? it.id ?? '')
    if (key && seen.has(key)) continue
    if (key) seen.add(key)
    out.push(it)
  }
  return out
}

export function NewPage() {
  const refreshNonce = useRefreshNonce('new')
  // 预约记在本机：任何一张卡切换后，整页按钮一起变
  const reserved = useReserved()
  const [tab, setTab] = useState<TabKey>('pick')
  const [error, setError] = useState('')
  const [pickMoreError, setPickMoreError] = useState('')
  const [calMoreError, setCalMoreError] = useState('')

  // ---- 新剧推荐：上架时间倒序，可按性别切 ----
  const [sex, setSex] = useState('')
  const [pick, setPick] = useState<ListItem[]>([])
  const [pickCursor, setPickCursor] = useState('')
  const [pickHasMore, setPickHasMore] = useState(false)
  const [pickBusy, setPickBusy] = useState(false)
  const pickSeq = useRef(0)

  const loadPick = useCallback(async (s: string, reset: boolean, cur: string) => {
    const mine = ++pickSeq.current
    setPickBusy(true)
    if (reset) {
      setError('')
      setPickMoreError('')
    } else {
      setPickMoreError('')
    }
    try {
      const sel: Record<string, string[]> = { sort: ['online_time'] }
      if (s) sel.gender = [s]
      const page = await api.theaterFilter(sel, reset ? '' : cur)
      if (mine !== pickSeq.current) return
      const list = page.items ?? []
      setPick((prev) => mergeList(prev, list, reset))
      setPickCursor(page.cursor ?? '')
      setPickHasMore(Boolean(page.has_more) && Boolean(page.cursor))
    } catch (e) {
      if (mine !== pickSeq.current) return
      const msg = e instanceof Error ? e.message : String(e)
      if (reset) setError(msg)
      else setPickMoreError(msg)
    } finally {
      if (mine === pickSeq.current) setPickBusy(false)
    }
  }, [])

  // ---- 上新日历：按日期 + 体裁 ----
  const [genre, setGenre] = useState('')
  const [dates, setDates] = useState<string[]>([])
  const [date, setDate] = useState('')
  const [cal, setCal] = useState<ListItem[]>([])
  const [calCursor, setCalCursor] = useState('')
  const [calHasMore, setCalHasMore] = useState(false)
  const [calBusy, setCalBusy] = useState(false)
  const calSeq = useRef(0)

  const loadCal = useCallback(async (d: string, g: string, reset: boolean, cur: string) => {
    const mine = ++calSeq.current
    setCalBusy(true)
    if (reset) {
      setError('')
      setCalMoreError('')
    } else {
      setCalMoreError('')
    }
    try {
      const page = await api.newest(reset ? '' : cur, reset ? d : '', g)
      if (mine !== calSeq.current) return
      if (page.dates?.length) setDates(page.dates)
      if (page.date) setDate(page.date)
      const list = page.items ?? []
      setCal((prev) => mergeList(prev, list, reset))
      setCalCursor(page.cursor ?? '')
      setCalHasMore(Boolean(page.has_more) && Boolean(page.cursor))
    } catch (e) {
      if (mine !== calSeq.current) return
      const msg = e instanceof Error ? e.message : String(e)
      if (reset) setError(msg)
      else setCalMoreError(msg)
    } finally {
      if (mine === calSeq.current) setCalBusy(false)
    }
  }, [])

  // 首屏只拉当前页签，切过去再拉
  useEffect(() => {
    setPick([])
    setCal([])
    void loadPick(sex, true, '')
    void loadCal('', genre, true, '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshNonce])

  const scrollRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [tab, date, sex])

  const busy = tab === 'pick' ? pickBusy : calBusy
  const hasMore = tab === 'pick' ? pickHasMore : calHasMore
  const moreError = tab === 'pick' ? pickMoreError : calMoreError
  const items = tab === 'pick' ? pick : cal

  const loadMore = () => {
    if (busy) return
    if (tab === 'pick' && pickHasMore && pickCursor) {
      void loadPick(sex, false, pickCursor)
    }
    if (tab === 'calendar' && calHasMore && calCursor) {
      void loadCal(date, genre, false, calCursor)
    }
  }

  const now = new Date()
  const todayKey = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate(),
  ).padStart(2, '0')}`
  const countText =
    tab === 'calendar' && date
      ? `${
          date === todayKey
            ? '今日上新'
            : date > todayKey
              ? `${dayParts(date).md} 待上线`
              : `${dayParts(date).md} 上新`
        } · ${items.length} 部`
      : `${items.length} 部`

  return (
    <div className={base.page}>
      <div className={css.head}>
        <h1 className={base.title}>新剧</h1>
        <div className={css.tabs}>
          {(
            [
              ['pick', '新剧推荐'],
              ['calendar', '上新日历'],
            ] as [TabKey, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              className={tab === k ? `${css.tab} ${css.tabOn}` : css.tab}
              onClick={() => setTab(k)}
            >
              {label}
            </button>
          ))}
        </div>
        <span className={css.count}>{countText}</span>
      </div>

      <div className={css.bar}>
        {tab === 'pick' ? (
          <>
            <div className={css.seg}>
              {SEXES.map((s) => (
                <button
                  key={s.value || 'all'}
                  className={sex === s.value ? `${css.segBtn} ${css.segOn}` : css.segBtn}
                  onClick={() => {
                    if (s.value === sex) return
                    setSex(s.value)
                    setPick([])
                    void loadPick(s.value, true, '')
                  }}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <span className={css.hint}>最新上架优先</span>
          </>
        ) : (
          <>
            <div className={css.seg}>
              {GENRES.map((g) => (
                <button
                  key={g.value || 'all'}
                  className={genre === g.value ? `${css.segBtn} ${css.segOn}` : css.segBtn}
                  onClick={() => {
                    if (g.value === genre) return
                    setGenre(g.value)
                    setCal([])
                    void loadCal('', g.value, true, '')
                  }}
                >
                  {g.label}
                </button>
              ))}
            </div>
            <div className={css.days}>
              {dates.map((d) => {
                const p = dayParts(d)
                const cls = [
                  css.day,
                  d === date ? css.dayOn : '',
                  d < todayKey ? css.dayPast : '',
                  d === todayKey ? css.dayToday : '',
                ]
                  .filter(Boolean)
                  .join(' ')
                return (
                  <button
                    key={d}
                    className={cls}
                    onClick={() => {
                      if (d === date) return
                      setDate(d)
                      setCal([])
                      void loadCal(d, genre, true, '')
                    }}
                  >
                    <b>{p.md}</b>
                    <i>{p.sub}</i>
                  </button>
                )
              })}
            </div>
          </>
        )}
      </div>

      <div className={`${base.scroll} scroll-area`} ref={scrollRef}>
        {error && (
          <div className={base.state}>
            <p className={base.stateText}>列表没拉下来：{error}</p>
            <button
              className={base.stateBtn}
              onClick={() =>
                tab === 'pick' ? void loadPick(sex, true, '') : void loadCal(date, genre, true, '')
              }
            >
              重试
            </button>
          </div>
        )}

        {busy && items.length === 0 && !error && <PosterGridSkeleton />}

        {items.length > 0 && (
          <div className={base.grid}>
            {items.map((it, i) => {
              const sid = it.series_id ?? it.id
              const pickedBadge = pickBadge(it, {
                dateFallback: false,
                suppressFresh: true,
              })
              const badge =
                it.online === false && !pickedBadge
                  ? { text: '预告', kind: 'server' as const }
                  : pickedBadge
              return (
                <PosterCard
                  key={`${sid ?? it.title}-${i}`}
                  title={it.title}
                  subtitle={subtitleOf(it)}
                  foot={heatOf(it) || undefined}
                  action={
                    // 只有还没上线的剧能预约（旧工程：rich 卡里 online === false 才出按钮）
                    it.online === false && sid
                      ? {
                          label: reserved[sid] ? '已预约' : '立即预约',
                          active: !!reserved[sid],
                          note: it.note || '点击预约，上线提醒你',
                          onClick: () =>
                            toggleReserve(sid, {
                              title: it.title,
                              cover: it.cover_url,
                              note: it.note,
                            }),
                        }
                      : undefined
                  }
                  badge={badge?.text}
                  badgeKind={badge?.kind}
                  badgeColors={badge?.colors}
                  badgeOrientation={badge?.orientation}
                  badgeIcon={badge?.icon}
                  cover={img(it.cover_url)}
                  hue={(i * 27 + 320) % 360}
                  onClick={() => sid && navigate(`/series/${sid}`)}
                />
              )
            })}
          </div>
        )}

        {!busy && !error && items.length === 0 && <p className={base.more}>还没有内容</p>}

        <InfiniteLoader
          count={items.length}
          hasMore={hasMore}
          loading={busy}
          error={items.length > 0 ? moreError : ''}
          onLoad={loadMore}
          endText={tab === 'pick' ? '已经到底了' : '这一天就这些了'}
        />
      </div>
    </div>
  )
}
