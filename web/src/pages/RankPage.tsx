import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { InfiniteLoader } from '../components/InfiniteLoader'
import { navigate } from '../app/router'
import { useRefreshNonce } from '../app/navStore'
import { api, img, type RankBoard, type RankContent, type RankItem, type RankPeriod } from '../api'
import { EmojiText } from '../app/emoji'
import { toggleReserve, useReserved } from '../app/reserveStore'
import base from './pages.module.css'
import css from './RankPage.module.css'

/** 各榜一句话说明，对不上就只显示更新时间 */
const BOARD_DESC: Record<string, string> = {
  推荐榜: '平台按综合热度推荐',
  热播榜: '近期播放量最高的剧集',
  臻果榜: '口碑与完播表现排名',
  预约榜: '即将上线剧集的预约人数排名',
  新剧榜: '红果上架 5 天内的剧集热度排名',
  热搜榜: '站内搜索热度排名',
  追更榜: '追更人数排名',
  必看榜: '编辑精选必看',
  收藏榜: '收藏人数排名',
  新季榜: '系列剧新一季的热度排名',
}

const TYPE_NAME: Record<number, string> = {
  1: '真人剧',
  1001: '真人剧',
  1002: '真人剧',
  1003: 'AI剧',
  1004: '漫剧',
}

/** 上架 30 天内的算新剧（官方「新剧」是平台口径，密度上跟它接近） */
function isFresh(at?: string) {
  if (!at) return false
  const d = new Date(`${at.slice(0, 10)}T00:00:00`)
  if (Number.isNaN(d.getTime())) return false
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  const days = Math.round((now.getTime() - d.getTime()) / 864e5)
  return days >= 0 && days <= 30
}

function todayLabel() {
  const d = new Date()
  return `${d.getMonth() + 1}月${d.getDate()}日已更新`
}

function fmtNum(n: number) {
  if (n >= 1e8) return `${(n / 1e8).toFixed(1).replace(/\.0$/, '')}亿`
  if (n >= 1e4) return `${(n / 1e4).toFixed(n >= 1e6 ? 0 : 1).replace(/\.0$/, '')}万`
  return String(n)
}

/** 榜单翻页按剧集 ID 去重；没有 series_id 的特殊行不参与去重 */
function mergeRankItems(prev: RankItem[], page: RankItem[], reset: boolean) {
  const out = reset ? [] : prev.slice()
  const seen = new Set(out.map((it) => String(it.series_id ?? '')).filter(Boolean))
  for (const it of page) {
    const key = String(it.series_id ?? '')
    if (key && seen.has(key)) continue
    if (key) seen.add(key)
    out.push(it)
  }
  return out
}

export function RankPage() {
  const refreshNonce = useRefreshNonce('rank')
  // 预约榜/预告行的「预约」按钮：跟新剧页共用一份本机记录
  const reserved = useReserved()
  const [contents, setContents] = useState<RankContent[]>([])
  const [items, setItems] = useState<RankItem[]>([])
  const [content, setContent] = useState('all')
  const [board, setBoard] = useState('')
  const [period, setPeriod] = useState('')
  const [cursor, setCursor] = useState('')
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [moreError, setMoreError] = useState('')
  const [histOpen, setHistOpen] = useState(false)
  const [histYear, setHistYear] = useState('')
  const histRef = useRef<HTMLDivElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const seq = useRef(0)

  const load = useCallback(
    async (c: string, b: string, next: 'reset' | 'more', cur: string, per = '') => {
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
        const res = await api.rank(c, b, reset ? '' : cur, per)
        if (mine !== seq.current) return
        // 演员榜上游给的是演员行，没有 series_id，这里整块不收
        const list = (res.contents || []).filter((x) => x.id !== 'actors')
        if (list.length > 0) setContents(list)
        setItems((prev) => mergeRankItems(prev, res.items ?? [], reset))
        setContent(res.content || c)
        setBoard(res.board || b)
        setPeriod(res.period || '')
        setCursor(res.cursor ?? '')
        setHasMore(Boolean(res.has_more) && Boolean(res.cursor))
      } catch (e) {
        if (mine !== seq.current) return
        const msg = e instanceof Error ? e.message : String(e)
        if (reset) setError(msg)
        else setMoreError(msg)
      } finally {
        if (mine === seq.current) setLoading(false)
      }
    },
    [],
  )

  // 首屏 / 点当前导航：回到默认内容榜
  useEffect(() => {
    setItems([])
    void load('', '', 'reset', '')
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [load, refreshNonce])

  const boards: RankBoard[] = contents.find((c) => c.id === content)?.boards ?? contents[0]?.boards ?? []
  const curBoard = boards.find((b) => b.id === board)
  const boardName = curBoard?.name || ''
  const desc = BOARD_DESC[boardName] || ''
  const history: RankPeriod[] = curBoard?.history || []

  // 档期：先一行总榜，再按年份倒序排月榜
  const { total, years } = useMemo(() => {
    let all: RankPeriod | undefined
    const buckets: { year: string; items: RankPeriod[] }[] = []
    for (const h of history) {
      if (!h.id.startsWith('date_')) continue
      if (h.id === 'date_all') {
        all = h
        continue
      }
      const year = h.id.slice(5, 9)
      let bucket = buckets.find((b) => b.year === year)
      if (!bucket) {
        bucket = { year, items: [] }
        buckets.push(bucket)
      }
      bucket.items.push(h)
    }
    buckets.sort((a, b) => b.year.localeCompare(a.year))
    for (const b of buckets) b.items.sort((a, z) => z.id.localeCompare(a.id))
    return { total: all, years: buckets }
  }, [history])

  const periodLabel =
    period === 'date_all'
      ? '总榜'
      : period
        ? `${period.slice(5, 9)}-${period.slice(9)} 月榜`
        : '当月'
  const yearShown = histYear || period.slice(5, 9) || years[0]?.year || ''

  useEffect(() => {
    setHistYear(period.slice(5, 9))
  }, [period])

  // 点空白 / Esc 收起档期面板
  useEffect(() => {
    if (!histOpen) return
    const onDown = (e: MouseEvent) => {
      if (histRef.current && !histRef.current.contains(e.target as Node)) setHistOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHistOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [histOpen])

  const pickPeriod = (id: string) => {
    setHistOpen(false)
    if (id === period) return
    // 立即切换档期胶囊，不等接口返回
    setPeriod(id)
    setItems([])
    void load(content, board, 'reset', '', id)
  }

  const loadMore = () => {
    if (loading || !hasMore || !cursor) return
    void load(content, board, 'more', cursor, period)
  }

  return (
    <div className={base.page}>
      <div className={css.head}>
        <h1 className={base.title}>排行榜</h1>
        <div className={css.contents}>
          {contents.map((c) => (
            <button
              key={c.id}
              className={c.id === content ? `${css.cTab} ${css.cTabOn}` : css.cTab}
              onClick={() => {
                if (c.id === content) return
                const defaultBoard = c.boards?.[0]?.id || ''
                // 立即切换分类胶囊与左侧默认榜，不等接口返回
                setContent(c.id)
                setBoard(defaultBoard)
                setPeriod('')
                setItems([])
                void load(c.id, defaultBoard, 'reset', '')
              }}
            >
              {c.name}
            </button>
          ))}
          {contents.length === 0 &&
            loading &&
            !error &&
            [56, 64, 52, 70, 58].map((w, i) => (
              <i key={`sk-c-${i}`} className={`${css.sk} ${css.skCTab}`} style={{ width: w }} />
            ))}
        </div>
      </div>

      <div className={css.body}>
        <aside className={css.boards}>
          {boards.map((b) => (
            <button
              key={b.id}
              className={b.id === board ? `${css.board} ${css.boardOn}` : css.board}
              onClick={() => {
                if (b.id === board) return
                // 立即切换左侧榜单胶囊，不等接口返回
                setBoard(b.id)
                setPeriod('')
                setItems([])
                void load(content, b.id, 'reset', '')
              }}
            >
              {b.name}
            </button>
          ))}
          {boards.length === 0 &&
            loading &&
            !error &&
            [72, 62, 78, 58, 70, 64, 54].map((w, i) => (
              <i key={`sk-b-${i}`} className={`${css.sk} ${css.skBoard}`} style={{ width: w }} />
            ))}
        </aside>

        <div className={`${css.main} scroll-area`} ref={scrollRef}>
          <div className={css.boardHead}>
            <h2>{boardName || '排行榜'}</h2>
            <span>{desc ? `${todayLabel()} · ${desc}` : todayLabel()}</span>
            {history.length > 0 && (
              <div className={css.histWrap} ref={histRef}>
                <button
                  className={histOpen ? `${css.histBtn} ${css.histBtnOn}` : css.histBtn}
                  onClick={() => {
                    setHistOpen((v) => !v)
                    setHistYear(period.slice(5, 9))
                  }}
                  title="切换总榜 / 月榜"
                >
                  <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden>
                    <rect x="3" y="5" width="18" height="16" rx="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
                    <path d="M3 10h18M8 3v4M16 3v4" stroke="currentColor" strokeWidth="1.8" fill="none" />
                  </svg>
                  {periodLabel}
                  <i className={css.caret} />
                </button>

                {histOpen && (
                  <div className={css.histPop}>
                    {total && (
                      <button
                        className={period === total.id ? `${css.histAll} ${css.histAllOn}` : css.histAll}
                        onClick={() => pickPeriod(total.id)}
                      >
                        {total.name || '总榜'}
                      </button>
                    )}
                    <div className={css.histYears}>
                      {years.map((g) => (
                        <button
                          key={g.year}
                          className={g.year === yearShown ? `${css.histYear} ${css.histYearOn}` : css.histYear}
                          onClick={() => setHistYear(g.year)}
                        >
                          {g.year}年
                        </button>
                      ))}
                    </div>
                    <div className={css.histMonths}>
                      {(years.find((g) => g.year === yearShown)?.items || []).map((h) => (
                        <button
                          key={h.id}
                          className={period === h.id ? `${css.histMon} ${css.histMonOn}` : css.histMon}
                          onClick={() => pickPeriod(h.id)}
                        >
                          {Number(h.id.slice(9))}月
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {error && (
            <div className={base.state}>
              <p className={base.stateText}>榜单没拉下来：{error}</p>
              <button className={base.stateBtn} onClick={() => void load(content, board, 'reset', '', period)}>
                重试
              </button>
            </div>
          )}

          <div className={css.list}>
            {items.map((r, i) => {
              const pos = r.position || r.rank || i + 1
              const lead = [
                TYPE_NAME[r.content_type || 0] || '',
                r.categories?.[0] || '',
                r.episode_count ? `全${r.episode_count}集` : '',
              ]
                .filter(Boolean)
                .join(' · ')
              const scoreIsHeat = (r.score || '').toString().includes('热度')
              const preview = Boolean(r.preview || r.reserve_text || r.publish_note)
              const sid = r.series_id ?? ''
              return (
                <button
                  key={`${sid}-${i}`}
                  className={css.row}
                  onClick={() => sid && navigate(`/series/${sid}`)}
                >
                  <span className={css.poster}>
                    {r.cover_url ? <img src={img(r.cover_url)} alt="" loading="lazy" /> : null}
                    {/* 名次压在封面左上角，前三名各一个颜色（旧工程 rkBadge） */}
                    <b className={pos <= 3 ? `${css.badge} ${css[`p${pos}`]}` : css.badge}>{pos}</b>
                  </span>

                  <span className={css.info}>
                    <span className={css.nameLine}>
                      <b>{r.title}</b>
                      {r.score && (
                        <em className={css.heat}>
                          <i className={css.flame} />
                          {r.score}
                        </em>
                      )}
                    </span>

                    {lead && <span className={css.meta}>{lead}</span>}

                    {r.hot_comment && (
                      <span className={css.hot}>
                        “<EmojiText text={r.hot_comment} />”
                      </span>
                    )}

                    {preview && (
                      <span className={css.bar}>
                        <span className={css.barLead}>预告</span>
                        {r.reserve_text && <span className={css.barTxt}>{r.reserve_text}</span>}
                        {r.publish_note && <span className={css.barTxt}>{r.publish_note}</span>}
                        <span
                          className={
                            r.subscribed || (sid && reserved[sid])
                              ? `${css.reserve} ${css.reserveOn}`
                              : css.reserve
                          }
                          role="button"
                          onClick={(e) => {
                            // 预约按钮在整行按钮里，必须拦住冒泡，别把详情页也点开
                            e.stopPropagation()
                            if (!sid) return
                            toggleReserve(sid, {
                              title: r.title,
                              cover: r.cover_url,
                              note: r.publish_note,
                            })
                          }}
                        >
                          {r.subscribed || (sid && reserved[sid]) ? '已预约' : '预约'}
                        </span>
                      </span>
                    )}

                    {(r.rating || isFresh(r.created_at) || r.heat || r.follow_count || r.digg_count) && (
                      <span className={css.chips}>
                        {r.rating && (
                          <i className={`${css.chip} ${css.rate}`}>
                            评分{String(r.rating).replace(/分$/, '')}
                          </i>
                        )}
                        {isFresh(r.created_at) && <i className={`${css.chip} ${css.fresh}`}>新剧</i>}
                        {typeof r.heat === 'number' && r.heat > 0 && !scoreIsHeat && (
                          <i className={css.chip}>{fmtNum(r.heat)}热度</i>
                        )}
                        {typeof r.follow_count === 'number' && r.follow_count > 0 && (
                          <i className={css.chip}>{fmtNum(r.follow_count)}收藏</i>
                        )}
                        {typeof r.digg_count === 'number' && r.digg_count > 0 && (
                          <i className={css.chip}>{fmtNum(r.digg_count)}点赞</i>
                        )}
                      </span>
                    )}

                    {r.promoted && <span className={css.foot}>平台推荐</span>}
                  </span>
                </button>
              )
            })}

            {loading &&
              items.length === 0 &&
              !error &&
              Array.from({ length: 8 }).map((_, i) => (
                <div className={css.skRow} key={`sk-r-${i}`} aria-hidden>
                  <i className={`${css.sk} ${css.skPoster}`} />
                  <div className={css.skInfo}>
                    <i className={`${css.sk} ${css.skTitle}`} />
                    <i className={`${css.sk} ${css.skMeta}`} />
                    <i className={`${css.sk} ${css.skHot}`} />
                    <span className={css.skChips}>
                      <i className={`${css.sk} ${css.skChip}`} />
                      <i className={`${css.sk} ${css.skChip}`} style={{ width: 64 }} />
                      <i className={`${css.sk} ${css.skChip}`} style={{ width: 46 }} />
                    </span>
                  </div>
                </div>
              ))}
          </div>

          {!loading && items.length === 0 && !error && <p className={base.more}>这个榜还没有内容</p>}

          <InfiniteLoader
            count={items.length}
            hasMore={hasMore}
            loading={loading}
            error={items.length > 0 ? moreError : ''}
            onLoad={loadMore}
            endText="已经到底了"
          />
        </div>
      </div>
    </div>
  )
}
