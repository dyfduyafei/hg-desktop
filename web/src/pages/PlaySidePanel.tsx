import { useCallback, useEffect, useRef, useState } from 'react'
import { api, img, type CommentItem, type DanmakuItem, type Episode, type SeriesDetail } from '../api'
import { EmojiText } from '../app/emoji'
import css from './PlaySidePanel.module.css'

type Tab = 'eps' | 'intro' | 'comments' | 'danmaku'
type CommentScope = 'ep' | 'series'

/** 选集分组：与参考客户端一致，每组 30 集 */
const GROUP_SIZE = 30

type Props = {
  title: string
  total: number
  eps: Episode[]
  idx: number
  detail?: SeriesDetail | null
  seriesId: string
  episodeId?: string
  danmaku: DanmakuItem[]
  dmOn: boolean
  onToggleDm: () => void
  onSendDanmaku: (text: string) => Promise<boolean>
  onPick: (index: number) => void
  onClose: () => void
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
  dmOn,
  onToggleDm,
  onSendDanmaku,
  onPick,
  onClose,
}: Props) {
  const [tab, setTab] = useState<Tab>('eps')
  const [group, setGroup] = useState(0)

  const groupCount = Math.max(1, Math.ceil(eps.length / GROUP_SIZE))
  const safeGroup = Math.min(group, groupCount - 1)
  const start = safeGroup * GROUP_SIZE
  const shown = eps.slice(start, start + GROUP_SIZE)

  // 切集后自动跳到该集所在分组
  useEffect(() => {
    setGroup(Math.floor(idx / GROUP_SIZE))
  }, [idx])

  const tabs: { key: Tab; label: string }[] = [
    { key: 'eps', label: '选集' },
    { key: 'intro', label: '简介' },
    { key: 'comments', label: '评论' },
    { key: 'danmaku', label: '弹幕' },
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
            onClick={() => setTab(t.key)}
          >
            {t.label}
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
                return (
                  <button
                    key={e.id}
                    data-current={active ? 'true' : undefined}
                    className={`${css.ep} ${active ? css.epOn : ''}`}
                    onClick={() => onPick(globalIndex)}
                    title={e.title || `第${e.number}集`}
                  >
                    {e.number}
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
            seriesId={seriesId}
            episodeId={episodeId}
            episodeNumber={eps[idx]?.number}
          />
        )}

        {tab === 'danmaku' && (
          <DanmakuView
            items={danmaku}
            on={dmOn}
            onToggle={onToggleDm}
            onSend={onSendDanmaku}
          />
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
  on,
  onToggle,
  onSend,
}: {
  items: DanmakuItem[]
  on: boolean
  onToggle: () => void
  onSend: (text: string) => Promise<boolean>
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [tip, setTip] = useState('')

  const submit = async () => {
    const body = text.trim()
    if (!body || busy) return
    setBusy(true)
    const ok = await onSend(body)
    setBusy(false)
    if (ok) {
      setText('')
      setTip('已发送（仅本机可见）')
      window.setTimeout(() => setTip(''), 2600)
    } else {
      setTip('发送失败，稍后再试')
    }
  }

  return (
    <div className={css.dm}>
      <div className={css.dmBar}>
        <span className={css.dmCount}>{items.length} 条</span>
        <button className={`${css.pill} ${on ? css.pillOn : ''}`} onClick={onToggle}>
          {on ? '弹幕开' : '弹幕关'}
        </button>
      </div>

      <div className={css.dmSend}>
        <input
          className={css.dmInput}
          value={text}
          maxLength={60}
          placeholder="发一条弹幕…"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void submit()
            }
            e.stopPropagation()
          }}
        />
        <button className={css.dmBtn} disabled={!text.trim() || busy} onClick={submit}>
          {busy ? '发送中' : '发送'}
        </button>
      </div>
      <div className={css.dmHint}>{tip || '官方接口未开放，发出的弹幕只在本机可见'}</div>

      {items.length === 0 ? (
        <div className={css.placeholder}>这一集还没有弹幕</div>
      ) : (
        <div className={css.dmList}>
          {items.map((d) => (
            <div key={d.id} className={css.dmRow}>
              <span className={css.dmTime}>{clockOf(d.offset_ms)}</span>
              <span className={css.dmText}>{d.text}</span>
              {d.local && <i className={css.dmLocal}>本地</i>}
            </div>
          ))}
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
}: {
  seriesId: string
  episodeId?: string
  episodeNumber?: number
}) {
  const canEpisode = Boolean(episodeId)
  const [scope, setScope] = useState<CommentScope>(canEpisode ? 'ep' : 'series')
  const [items, setItems] = useState<CommentItem[]>([])
  const [total, setTotal] = useState(0)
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
      setTotal(page.total ?? 0)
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
          </button>
          <button
            className={`${css.pill} ${scope === 'series' ? css.pillOn : ''}`}
            onClick={() => setScope('series')}
          >
            本剧
          </button>
          {total > 0 && <span className={css.cmCount}>{total} 条</span>}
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
