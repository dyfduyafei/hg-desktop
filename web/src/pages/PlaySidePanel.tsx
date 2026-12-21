import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, img, type CommentItem, type DanmakuItem, type Episode, type SeriesDetail } from '../api'
import { EmojiText } from '../app/emoji'
import { loadDuration, loadPosition } from '../app/playback'
import css from './PlaySidePanel.module.css'

export type Tab = 'eps' | 'intro' | 'comments' | 'danmaku'
type CommentScope = 'ep' | 'series'

/** 选集分组：与参考客户端一致，每组 30 集 */
const GROUP_SIZE = 30

/** Tab 数量紧凑格式：过万显示 x.x万、过亿显示 x.x亿 */
function fmtCount(n: number): string {
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1).replace(/\.0$/, '')}亿`
  if (n >= 10_000) return `${(n / 10_000).toFixed(1).replace(/\.0$/, '')}万`
  return String(n)
}

type Props = {
  title: string
  total: number
  eps: Episode[]
  idx: number
  detail?: SeriesDetail | null
  seriesId: string
  episodeId?: string
  danmaku: DanmakuItem[]
  /** 当前播放秒数，用来在弹幕列表里实时定位 */
  current: number
  onSeek: (sec: number) => void
  onPick: (index: number) => void
  onClose: () => void
  /** 受控当前 tab：供播放页 HUD 按钮直接切到评论 / 选集 */
  tab: Tab
  onTabChange: (tab: Tab) => void
  /** 剧级评论总数回传（面板“本剧”页签使用）。 */
  onSeriesCount?: (count: number | null) => void
  /** 当前集评论总数回传，用于播放页 HUD 评论按钮。 */
  onEpisodeCount?: (count: number | null) => void
}

export function PlaySidePanel({
  title,
  total,
  eps,
  idx,
  detail,
  seriesId,
  episodeId,
  danmaku,
  current,
  onSeek,
  onPick,
  onClose,
  tab,
  onTabChange,
  onSeriesCount,
  onEpisodeCount,
}: Props) {
  const [group, setGroup] = useState(0)
  const [epCommentCount, setEpCommentCount] = useState<number | null>(null)
  const [seriesCommentCount, setSeriesCommentCount] = useState<number | null>(null)

  const groupCount = Math.max(1, Math.ceil(eps.length / GROUP_SIZE))
  const safeGroup = Math.min(group, groupCount - 1)
  const start = safeGroup * GROUP_SIZE
  const shown = eps.slice(start, start + GROUP_SIZE)

  // 切集后自动跳到该集所在分组
  useEffect(() => {
    setGroup(Math.floor(idx / GROUP_SIZE))
  }, [idx])

  // 评论数量：Tab 与面板「本集 / 本剧」共用，各取 count=1 的 total。
  // 评论列表与翻页由 CommentsView 自行加载，互不影响。
  useEffect(() => {
    if (!seriesId) {
      setEpCommentCount(null)
      setSeriesCommentCount(null)
      onEpisodeCount?.(null)
      onSeriesCount?.(null)
      return
    }
    let alive = true
    setEpCommentCount(null)
    setSeriesCommentCount(null)
    onEpisodeCount?.(null)
    const toCount = (p: { total?: number }) =>
      typeof p.total === 'number' ? p.total : null
    api
      .comments(seriesId, '', 1)
      .then((p) => {
        if (!alive) return
        const n = toCount(p)
        setSeriesCommentCount(n)
        onSeriesCount?.(n)
      })
      .catch(() => {
        if (alive) setSeriesCommentCount(null)
      })
    if (episodeId) {
      api
        .episodeComments(seriesId, episodeId, '', 1)
        .then((p) => {
          if (!alive) return
          const n = toCount(p)
          setEpCommentCount(n)
          onEpisodeCount?.(n)
        })
        .catch(() => {
          if (!alive) return
          setEpCommentCount(null)
          onEpisodeCount?.(null)
        })
    } else {
      onEpisodeCount?.(null)
    }
    return () => {
      alive = false
    }
  }, [seriesId, episodeId, onEpisodeCount, onSeriesCount])

  const tabs: { key: Tab; label: string; count?: number | null }[] = [
    { key: 'eps', label: '选集' },
    { key: 'intro', label: '简介' },
    {
      key: 'comments',
      label: '评论',
      count: episodeId ? epCommentCount : seriesCommentCount,
    },
    { key: 'danmaku', label: '弹幕', count: danmaku.length },
  ]

  return (
    <aside className={css.panel}>
      <div className={css.head}>
        <div className={css.titleRow}>
          <div className={css.title} title={title}>
            {title}
          </div>
          <button className={css.close} onClick={onClose} aria-label="关闭面板">
            <svg viewBox="0 0 24 24" width="16" height="16">
              <path
                d="M6 6l12 12M18 6L6 18"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
        <div className={css.sub}>全 {total || eps.length} 集</div>
      </div>

      <div className={css.tabs}>
        {tabs.map((t) => (
          <button
            key={t.key}
            className={`${css.tab} ${tab === t.key ? css.tabOn : ''}`}
            onClick={() => onTabChange(t.key)}
          >
            {t.label}
            {typeof t.count === 'number' && t.count > 0 && (
              <span className={css.tabNum}>{fmtCount(t.count)}</span>
            )}
          </button>
        ))}
      </div>

      <div className={css.body}>
        {tab === 'eps' && (
          <>
            {groupCount > 1 && (
              <div className={css.groups}>
                {Array.from({ length: groupCount }, (_, g) => {
                  const from = g * GROUP_SIZE + 1
                  const to = Math.min((g + 1) * GROUP_SIZE, eps.length)
                  return (
                    <button
                      key={g}
                      className={`${css.pill} ${g === safeGroup ? css.pillOn : ''}`}
                      onClick={() => setGroup(g)}
                    >
                      {from}-{to}
                    </button>
                  )
                })}
              </div>
            )}

            <div className={css.grid} data-eps-grid>
              {shown.map((e, i) => {
                // 全局下标：分组偏移 + 组内位置
                const globalIndex = start + i
                const active = globalIndex === idx
                const pos = loadPosition(e.id)
                const dur = loadDuration(e.id)
                const rawPct = pos > 0 && dur > 0 ? (pos / dur) * 100 : 0
                const pct = rawPct > 0.5 ? Math.min(100, rawPct) : 0
                const done = rawPct >= 95
                return (
                  <button
                    key={e.id}
                    data-current={active ? 'true' : undefined}
                    className={`${css.ep} ${active ? css.epOn : ''}`}
                    onClick={() => onPick(globalIndex)}
                    title={e.title || `第${e.number}集`}
                  >
                    {e.number}
                    {pct > 0 && (
                      <i
                        className={
                          done ? `${css.epProg} ${css.epProgDone}` : css.epProg
                        }
                        style={{ width: `${pct}%` }}
                      />
                    )}
                  </button>
                )
              })}
            </div>
          </>
        )}

        {tab === 'intro' &&
          (detail?.description ? (
            <p className={css.intro}>{detail.description}</p>
          ) : (
            <div className={css.placeholder}>暂无简介</div>
          ))}

        {tab === 'comments' && (
          <CommentsView
            key={episodeId || `series-${seriesId}`}
            seriesId={seriesId}
            episodeId={episodeId}
            episodeNumber={eps[idx]?.number}
            epCount={epCommentCount}
            seriesCount={seriesCommentCount}
          />
        )}

        {tab === 'danmaku' && (
          <DanmakuView items={danmaku} current={current} onSeek={onSeek} />
        )}
      </div>
    </aside>
  )
}

/* ---------------- 弹幕 ---------------- */

function clockOf(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

function DanmakuView({
  items,
  current,
  onSeek,
}: {
  items: DanmakuItem[]
  current: number
  onSeek: (sec: number) => void
}) {
  const listRef = useRef<HTMLDivElement | null>(null)
  /* 用户自己滚了列表就先别抢镜头，静一会儿再恢复跟随 */
  const manualAt = useRef(0)

  /* 当前该条：offset 刚过去的那一条 */
  const activeIdx = useMemo(() => {
    const ms = Math.max(0, current) * 1000
    let k = -1
    for (let i = 0; i < items.length; i += 1) {
      if (items[i].offset_ms <= ms) k = i
      else break
    }
    return k
  }, [items, current])

  useEffect(() => {
    if (activeIdx < 0) return
    if (Date.now() - manualAt.current < 4000) return
    const box = listRef.current
    const el = box?.querySelector<HTMLElement>(`[data-dm="${activeIdx}"]`)
    if (!box || !el) return
    const top = el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2
    box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  }, [activeIdx])

  return (
    <div className={css.dm}>
      <div className={css.dmBar}>
        <span className={css.dmCount}>这一集 {items.length} 条</span>
        <span className={css.dmNote}>跟随播放定位 · 点一条跳过去</span>
      </div>

      {items.length === 0 ? (
        <div className={css.placeholder}>这一集还没有弹幕</div>
      ) : (
        <div
          className={css.dmList}
          ref={listRef}
          onWheel={() => {
            manualAt.current = Date.now()
          }}
          onPointerDown={() => {
            manualAt.current = Date.now()
          }}
        >
          {items.map((d, i) => {
            const on = i === activeIdx
            const past = i < activeIdx
            return (
              <button
                key={d.id}
                data-dm={i}
                data-on={on ? 'true' : undefined}
                className={`${css.dmRow} ${on ? css.dmRowOn : ''} ${past ? css.dmRowPast : ''}`}
                onClick={() => onSeek(d.offset_ms / 1000)}
                title="跳到这条弹幕的时间点"
              >
                <span className={css.dmTime}>{clockOf(d.offset_ms)}</span>
                <span className={css.dmText}>
                  <EmojiText text={d.text} />
                </span>
                {d.local && <i className={css.dmLocal}>本地</i>}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* ---------------- 评论 ---------------- */

function fmtTime(ts?: number): string {
  if (!ts) return ''
  // 内核时间可能是秒，也可能是毫秒
  const ms = ts > 1e12 ? ts : ts * 1000
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return ''
  const diff = Date.now() - ms
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}天前`
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function CommentsView({
  seriesId,
  episodeId,
  episodeNumber,
  epCount,
  seriesCount,
}: {
  seriesId: string
  episodeId?: string
  episodeNumber?: number
  epCount?: number | null
  seriesCount?: number | null
}) {
  const canEpisode = Boolean(episodeId)
  const [scope, setScope] = useState<CommentScope>(canEpisode ? 'ep' : 'series')
  const [items, setItems] = useState<CommentItem[]>([])
  const [cursor, setCursor] = useState('')
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const reqId = useRef(0)

  // 本集随切集换 id；本剧只跟剧 id
  const targetId = scope === 'ep' ? episodeId : seriesId

  const fetchFirst = useCallback(async () => {
    if (!seriesId || !targetId) return
    const rid = ++reqId.current
    setLoading(true)
    setError('')
    setItems([])
    setCursor('')
    setHasMore(false)
    try {
      const page =
        scope === 'ep' && episodeId
          ? await api.episodeComments(seriesId, episodeId, '', 20)
          : await api.comments(seriesId, '', 20)
      if (rid !== reqId.current) return
      setItems(page.items ?? [])
      setCursor(page.cursor ?? '')
      setHasMore(Boolean(page.has_more))
      if (page.unavailable) setError(page.reason || '评论暂时取不到')
    } catch {
      if (rid === reqId.current) setError('评论加载失败，请稍后重试')
    } finally {
      if (rid === reqId.current) setLoading(false)
    }
  }, [seriesId, episodeId, scope, targetId])

  useEffect(() => {
    // 没有分集 id 时强制落在剧评
    if (scope === 'ep' && !episodeId) {
      setScope('series')
      return
    }
    fetchFirst()
  }, [fetchFirst, scope, episodeId])

  const loadMore = async () => {
    if (loadingMore || !hasMore || !cursor) return
    setLoadingMore(true)
    try {
      const page =
        scope === 'ep' && episodeId
          ? await api.episodeComments(seriesId, episodeId, cursor, 20)
          : await api.comments(seriesId, cursor, 20)
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.id))
        return [...prev, ...(page.items ?? []).filter((x) => !seen.has(x.id))]
      })
      setCursor(page.cursor ?? '')
      setHasMore(Boolean(page.has_more))
    } catch {
      // 翻页失败保留已加载内容，下次可再点
    } finally {
      setLoadingMore(false)
    }
  }

  return (
    <div className={css.cm}>
      {canEpisode && (
        <div className={css.scopeBar}>
          <button
            className={`${css.pill} ${scope === 'ep' ? css.pillOn : ''}`}
            onClick={() => setScope('ep')}
          >
            本集{episodeNumber ? ` ${episodeNumber}` : ''}
            {epCount != null && epCount > 0 && (
              <span className={css.pillNum}>{fmtCount(epCount)}</span>
            )}
          </button>
          <button
            className={`${css.pill} ${scope === 'series' ? css.pillOn : ''}`}
            onClick={() => setScope('series')}
          >
            本剧
            {seriesCount != null && seriesCount > 0 && (
              <span className={css.pillNum}>{fmtCount(seriesCount)}</span>
            )}
          </button>
        </div>
      )}

      {loading ? (
        <div className={css.placeholder}>评论加载中…</div>
      ) : error && items.length === 0 ? (
        <div className={css.placeholder}>
          <div>{error}</div>
          <button className={css.retry} onClick={fetchFirst}>
            重试
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className={css.placeholder}>还没有评论，来抢沙发～</div>
      ) : (
        <>
          <div className={css.cmList}>
            {items.map((c) => (
              <div key={c.id} className={css.cmItem}>
                <div className={css.cmAva}>
                  {c.avatar ? (
                    <img src={img(c.avatar)} alt="" />
                  ) : (
                    <span>{(c.user || '匿').slice(0, 1)}</span>
                  )}
                </div>
                <div className={css.cmMain}>
                  <div className={css.cmName}>
                    {c.user || '匿名用户'}
                    {c.local && <i className={css.cmLocal}>本地</i>}
                    {c.location && <i className={css.cmLoc}>{c.location}</i>}
                  </div>
                  <p className={css.cmText}>
                    <EmojiText text={c.text} />
                  </p>
                  <div className={css.cmMeta}>
                    {c.created_at ? <span>{fmtTime(c.created_at)}</span> : null}
                    <span>♥ {c.likes || 0}</span>
                    {c.replies ? <span>回复 {c.replies}</span> : null}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className={css.moreWrap}>
            {loadingMore ? (
              <span className={css.moreTip}>加载中…</span>
            ) : hasMore ? (
              <button className={css.moreBtn} onClick={loadMore}>
                加载更多
              </button>
            ) : (
              <span className={css.moreTip}>没有更多了</span>
            )}
          </div>
        </>
      )}
    </div>
  )
}
