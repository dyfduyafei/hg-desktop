import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, img, type CommentItem, type DanmakuItem, type Episode, type SeriesDetail } from '../api'
import { EmojiText, useEmojiPictures } from '../app/emoji'
import { useAccount } from '../app/accountStore'
import { loadDuration, loadPosition } from '../app/playback'
import { DownloadSheet } from '../components/DownloadSheet'
import { Icon } from '../components/Icon'
import { InfiniteLoader } from '../components/InfiniteLoader'
import css from './PlaySidePanel.module.css'

export type Tab = 'eps' | 'intro' | 'comments' | 'danmaku'
type CommentScope = 'ep' | 'series'

/** 选集分组：与剧集详情页保持一致，每 50 集一组 */
const GROUP_SIZE = 50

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
  const [dlOpen, setDlOpen] = useState(false)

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
        <div className={css.subRow}>
          <span className={css.sub}>全 {total || eps.length} 集</span>
          <button
            type="button"
            className={css.dlEntry}
            onClick={() => setDlOpen(true)}
            title="选择剧集下载"
          >
            <Icon name="downloads" size={13} />
            下载
          </button>
        </div>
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
              <div className={css.epGroups}>
                {Array.from({ length: groupCount }, (_, g) => {
                  const from = g * GROUP_SIZE + 1
                  const to = Math.min((g + 1) * GROUP_SIZE, eps.length)
                  const active = g === safeGroup
                  return (
                    <button
                      key={g}
                      className={`${css.epGroup} ${active ? css.epGroupOn : ''}`}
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
            epCount={epCommentCount}
            seriesCount={seriesCommentCount}
          />
        )}

        {tab === 'danmaku' && (
          <DanmakuView items={danmaku} current={current} onSeek={onSeek} />
        )}
      </div>

      <DownloadSheet
        open={dlOpen}
        onClose={() => setDlOpen(false)}
        seriesId={seriesId}
        title={title}
        episodes={eps}
        initialIndex={idx >= 0 && idx < eps.length ? idx : -1}
      />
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

/* 官方评论写接口未打通前，自己发出的图文/回复先按“剧 + 评论范围 + 集”存在本机。 */
type LocalCommentDB = {
  tops: CommentItem[]
  replies: Record<string, CommentItem[]>
}

function emptyCommentDB(): LocalCommentDB {
  return { tops: [], replies: {} }
}

function commentStorageKey(seriesId: string, scope: CommentScope, targetId: string) {
  return `hg.desktop.play-comments.v1.${seriesId}.${scope}.${targetId}`
}

function readCommentDB(key: string): LocalCommentDB {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return emptyCommentDB()
    const parsed = JSON.parse(raw) as Partial<LocalCommentDB>
    return {
      tops: Array.isArray(parsed.tops) ? parsed.tops : [],
      replies: parsed.replies && typeof parsed.replies === 'object' ? parsed.replies : {},
    }
  } catch {
    return emptyCommentDB()
  }
}

function writeCommentDB(key: string, db: LocalCommentDB) {
  try {
    localStorage.setItem(key, JSON.stringify(db))
    return ''
  } catch {
    return '本机存储空间不足，图片可能未保留'
  }
}

function mergeComments(primary: CommentItem[], secondary: CommentItem[]) {
  const seen = new Set<string>()
  const out: CommentItem[] = []
  for (const item of [...primary, ...secondary]) {
    if (!item?.id || seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
  }
  return out
}

function fileToCommentImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('图片读取失败'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('图片解析失败'))
      img.onload = () => {
        const scale = Math.min(1, 720 / Math.max(img.width, img.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(img.width * scale))
        canvas.height = Math.max(1, Math.round(img.height * scale))
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve(String(reader.result || ''))
          return
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/jpeg', 0.82))
      }
      img.src = String(reader.result || '')
    }
    reader.readAsDataURL(file)
  })
}

function CommentEmojiPanel({ onPick }: { onPick: (code: string) => void }) {
  const pics = useEmojiPictures()
  const names = Object.keys(pics).slice(0, 240)
  return (
    <div className={css.emojiPop}>
      <div className={css.emojiGrid}>
        {names.map((name) => (
          <button key={name} type="button" title={name} onClick={() => onPick(name)}>
            <img src={pics[name]} alt={name} draggable={false} />
          </button>
        ))}
      </div>
    </div>
  )
}

function CommentsView({
  seriesId,
  episodeId,
  epCount,
  seriesCount,
}: {
  seriesId: string
  episodeId?: string
  epCount?: number | null
  seriesCount?: number | null
}) {
  const profile = useAccount((s) => s.profile)
  const nickname = profile?.nickname?.trim() || '我'

  const canEpisode = Boolean(episodeId)
  const [scope, setScope] = useState<CommentScope>(canEpisode ? 'ep' : 'series')
  const [serverItems, setServerItems] = useState<CommentItem[]>([])
  const [cursor, setCursor] = useState('')
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [moreErr, setMoreErr] = useState('')
  const reqId = useRef(0)

  // 本集随切集换 id；本剧只跟剧 id
  const targetId = scope === 'ep' ? episodeId : seriesId
  const storageKey = commentStorageKey(seriesId, scope, targetId || seriesId)

  const [db, setDb] = useState<LocalCommentDB>(() => readCommentDB(storageKey))
  const [draft, setDraft] = useState('')
  const [pics, setPics] = useState<string[]>([])
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [imgBusy, setImgBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const [composerNote, setComposerNote] = useState('')
  const fileRef = useRef<HTMLInputElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  type ReplyState = {
    items: CommentItem[]
    cursor: string
    hasMore: boolean
    loading: boolean
    loadingMore: boolean
    note: string
  }
  const [replyMap, setReplyMap] = useState<Record<string, ReplyState>>({})
  const [replyToId, setReplyToId] = useState('')
  const [replyDraft, setReplyDraft] = useState('')
  const [replySending, setReplySending] = useState(false)

  useEffect(() => {
    setDb(readCommentDB(storageKey))
    setReplyMap({})
    setReplyToId('')
    setReplyDraft('')
    setDraft('')
    setPics([])
    setEmojiOpen(false)
    setComposerNote('')
  }, [storageKey])

  const items = useMemo(() => mergeComments(db.tops, serverItems), [db.tops, serverItems])

  const commitDb = useCallback(
    (next: LocalCommentDB) => {
      setDb(next)
      setComposerNote(writeCommentDB(storageKey, next))
    },
    [storageKey],
  )

  const fetchFirst = useCallback(async () => {
    if (!seriesId || !targetId) return
    const rid = ++reqId.current
    setLoading(true)
    setLoadingMore(false)
    setError('')
    setMoreErr('')
    setServerItems([])
    setCursor('')
    setHasMore(false)
    try {
      const page =
        scope === 'ep' && episodeId
          ? await api.episodeComments(seriesId, episodeId, '', 20)
          : await api.comments(seriesId, '', 20)
      if (rid !== reqId.current) return
      setServerItems(page.items ?? [])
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
    const rid = reqId.current
    setLoadingMore(true)
    setMoreErr('')
    try {
      const page =
        scope === 'ep' && episodeId
          ? await api.episodeComments(seriesId, episodeId, cursor, 20)
          : await api.comments(seriesId, cursor, 20)
      // 切集/切「本集·本剧」后旧请求才返回：丢弃，别把上一集的评论混进来。
      if (rid !== reqId.current) return
      setServerItems((prev) => mergeComments(prev, page.items ?? []))
      setCursor(page.cursor ?? '')
      setHasMore(Boolean(page.has_more))
      if (page.unavailable) setMoreErr(page.reason || '评论暂时取不到')
    } catch {
      // 翻页失败保留已加载内容，底部给重试，不把整列换成错误页
      if (rid === reqId.current) setMoreErr('评论加载失败，请稍后重试')
    } finally {
      setLoadingMore(false)
    }
  }

  const loadReplies = useCallback(
    async (comment: CommentItem, more = false) => {
      const parentId = comment.id
      const current = replyMap[parentId]
      if (current?.loading || current?.loadingMore) return
      if (more && (!current?.hasMore || !current.cursor)) return

      // 本机评论没有官方 comment_id，回复也只保存在本机，不能请求官方回复接口。
      if (comment.local || parentId.startsWith('local-')) {
        setReplyMap((prev) => ({
          ...prev,
          [parentId]: {
            items: db.replies[parentId] ?? [],
            cursor: '',
            hasMore: false,
            loading: false,
            loadingMore: false,
            note: '',
          },
        }))
        return
      }

      const cursor = more ? current?.cursor ?? '' : ''
      setReplyMap((prev) => ({
        ...prev,
        [parentId]: {
          items: more ? prev[parentId]?.items ?? [] : [],
          cursor,
          hasMore: prev[parentId]?.hasMore ?? false,
          loading: !more,
          loadingMore: more,
          note: more ? '' : '回复加载中…',
        },
      }))

      try {
        const page = await api.commentReplies(
          seriesId,
          episodeId ?? '',
          parentId,
          scope === 'ep' ? 'episode' : 'series',
          cursor,
          20,
        )
        if (parentId !== comment.id) return
        const localReplies = more ? [] : db.replies[parentId] ?? []
        const oldItems = more ? replyMap[parentId]?.items ?? [] : []
        const merged = mergeComments([...localReplies, ...oldItems], page.items ?? [])
        setReplyMap((prev) => ({
          ...prev,
          [parentId]: {
            items: merged,
            cursor: page.cursor ?? '',
            hasMore: Boolean(page.has_more),
            loading: false,
            loadingMore: false,
            note: page.unavailable
              ? page.reason || '回复暂时取不到'
              : merged.length
                ? ''
                : '还没有回复',
          },
        }))
      } catch {
        setReplyMap((prev) => ({
          ...prev,
          [parentId]: {
            items: prev[parentId]?.items ?? db.replies[parentId] ?? [],
            cursor,
            hasMore: prev[parentId]?.hasMore ?? false,
            loading: false,
            loadingMore: false,
            note: '回复加载失败，可稍后重试',
          },
        }))
      }
    },
    [replyMap, db.replies, seriesId, episodeId, scope],
  )

  const toggleReplies = (comment: CommentItem) => {
    if (replyMap[comment.id]) {
      setReplyMap((prev) => {
        const next = { ...prev }
        delete next[comment.id]
        return next
      })
      if (replyToId === comment.id) setReplyToId('')
    } else {
      void loadReplies(comment)
    }
  }

  const openReplyEditor = (comment: CommentItem) => {
    setReplyToId(comment.id)
    setReplyDraft('')
    if (!replyMap[comment.id]) void loadReplies(comment)
  }

  const pickImages = async (files: FileList | null) => {
    if (!files?.length) return
    const room = Math.max(0, 3 - pics.length)
    const picked = Array.from(files).slice(0, room)
    if (!picked.length) return
    setImgBusy(true)
    try {
      const dataUrls: string[] = []
      for (const file of picked) dataUrls.push(await fileToCommentImage(file))
      setPics((prev) => [...prev, ...dataUrls].slice(0, 3))
    } catch {
      setComposerNote('图片读取失败，请换一张试试')
    } finally {
      setImgBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const sendTopComment = () => {
    const text = draft.trim()
    if ((!text && pics.length === 0) || sending) return
    setSending(true)
    const item: CommentItem = {
      id: `local-c-${Date.now()}`,
      text,
      user: nickname,
      images: pics.length ? pics : undefined,
      created_at: Math.floor(Date.now() / 1000),
      local: true,
    }
    commitDb({ ...db, tops: [item, ...db.tops].slice(0, 50) })
    setDraft('')
    setPics([])
    setEmojiOpen(false)
    setSending(false)
    inputRef.current?.focus()
  }

  const sendReply = (parent: CommentItem) => {
    const text = replyDraft.trim()
    if (!text || replySending) return
    setReplySending(true)
    const item: CommentItem = {
      id: `local-r-${Date.now()}`,
      text,
      user: nickname,
      reply_to_user: parent.user,
      created_at: Math.floor(Date.now() / 1000),
      local: true,
    }
    const oldReplies = db.replies[parent.id] ?? []
    const nextReplies = [item, ...oldReplies].slice(0, 100)
    commitDb({
      ...db,
      replies: { ...db.replies, [parent.id]: nextReplies },
    })
    setReplyMap((prev) => ({
      ...prev,
      [parent.id]: {
        items: [item, ...(prev[parent.id]?.items ?? [])],
        cursor: prev[parent.id]?.cursor ?? '',
        hasMore: prev[parent.id]?.hasMore ?? false,
        loading: false,
        loadingMore: false,
        note: '',
      },
    }))
    setReplyDraft('')
    setReplyToId('')
    setReplySending(false)
  }

  const localReplyCount = (comment: CommentItem) => db.replies[comment.id]?.length ?? 0

  return (
    <div className={css.cm}>
      {canEpisode && (
        <div className={css.scopeBar}>
          <button
            className={`${css.pill} ${scope === 'ep' ? css.pillOn : ''}`}
            onClick={() => setScope('ep')}
          >
            本集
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

      {/* scroll-area 让 InfiniteLoader 的哨兵以本容器为 IntersectionObserver root */}
      <div className={`${css.cmScroll} scroll-area`}>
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
              {items.map((c) => {
                const replyState = replyMap[c.id]
                const replyCount = (c.replies || 0) + localReplyCount(c)
                const replyOpen = Boolean(replyState)
                return (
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
                        {c.local && <i className={css.cmLocal}>本机</i>}
                        {c.location && <i className={css.cmLoc}>{c.location}</i>}
                      </div>
                      {c.text && (
                        <p className={css.cmText}>
                          <EmojiText text={c.text} />
                        </p>
                      )}
                      {c.images?.length ? (
                        <div className={css.cmPics}>
                          {c.images.map((src, i) => (
                            <img
                              key={`${c.id}-img-${i}`}
                              src={src}
                              alt="评论图片"
                              loading="lazy"
                              onClick={() => window.open(src, '_blank')}
                            />
                          ))}
                        </div>
                      ) : null}
                      <div className={css.cmMeta}>
                        {c.created_at ? <span>{fmtTime(c.created_at)}</span> : null}
                        <span>♥ {c.likes || 0}</span>
                        <button
                          type="button"
                          className={css.replyBtn}
                          onClick={() => openReplyEditor(c)}
                        >
                          回复
                        </button>
                      </div>

                      {replyCount > 0 && (
                        <button
                          type="button"
                          className={css.replyToggle}
                          onClick={() => toggleReplies(c)}
                        >
                          {replyOpen ? '收起回复' : `展开 ${replyCount} 条回复`}
                        </button>
                      )}

                      {replyToId === c.id && (
                        <div className={css.replyComposer}>
                          <input
                            autoFocus
                            value={replyDraft}
                            maxLength={300}
                            placeholder={`回复 @${c.user || '匿名用户'}：`}
                            onChange={(e) => setReplyDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') sendReply(c)
                              if (e.key === 'Escape') setReplyToId('')
                            }}
                          />
                          <button
                            type="button"
                            className={css.replySend}
                            disabled={!replyDraft.trim() || replySending}
                            onClick={() => sendReply(c)}
                          >
                            发送
                          </button>
                          <button
                            type="button"
                            className={css.replyCancel}
                            onClick={() => setReplyToId('')}
                          >
                            ×
                          </button>
                        </div>
                      )}

                      {replyOpen && (
                        <div className={css.replyPanel}>
                          {replyState?.loading ? (
                            <div className={css.replyHint}>回复加载中…</div>
                          ) : replyState?.items.length ? (
                            replyState.items.map((r) => (
                              <div key={r.id} className={css.replyItem}>
                                <div className={css.replyAva}>
                                  {r.avatar ? (
                                    <img src={img(r.avatar)} alt="" />
                                  ) : (
                                    <span>{(r.user || '匿').slice(0, 1)}</span>
                                  )}
                                </div>
                                <div className={css.replyMain}>
                                  <div className={css.replyName}>
                                    {r.user || '匿名用户'}
                                    {r.local && <i className={css.cmLocal}>本机</i>}
                                  </div>
                                  <p className={css.replyText}>
                                    {r.reply_to_user && (
                                      <span className={css.replyAt}>
                                        回复 @{r.reply_to_user}：
                                      </span>
                                    )}
                                    <EmojiText text={r.text} />
                                  </p>
                                  <div className={css.replyMeta}>
                                    {r.created_at ? <span>{fmtTime(r.created_at)}</span> : null}
                                    <span>♥ {r.likes || 0}</span>
                                  </div>
                                </div>
                              </div>
                            ))
                          ) : (
                            <div className={css.replyHint}>{replyState?.note || '还没有回复'}</div>
                          )}
                          {replyState?.hasMore && replyState.cursor && (
                            <button
                              type="button"
                              className={css.replyMore}
                              disabled={replyState.loadingMore}
                              onClick={() => loadReplies(c, true)}
                            >
                              {replyState.loadingMore ? '加载中…' : '加载更多回复'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* 上滑到底自动续拉：与片库/排行/我的等页共用同一套哨兵，提前 500px 预加载 */}
            <InfiniteLoader
              count={items.length}
              hasMore={hasMore}
              loading={loadingMore}
              error={moreErr}
              onLoad={() => void loadMore()}
            />
          </>
        )}
      </div>

      <div className={css.composerWrap}>
        {composerNote && <div className={css.composerNote}>{composerNote}</div>}
        {pics.length > 0 && (
          <div className={css.picBar}>
            {pics.map((src, i) => (
              <span className={css.picChip} key={`pending-${i}`}>
                <img src={src} alt="待发送" />
                <button
                  type="button"
                  onClick={() => setPics((prev) => prev.filter((_, idx) => idx !== i))}
                >
                  ×
                </button>
              </span>
            ))}
            <span className={css.picCount}>{pics.length}/3</span>
          </div>
        )}

        {emojiOpen && (
          <CommentEmojiPanel
            onPick={(code) => {
              setDraft((v) => `${v}${code}`.slice(0, 500))
              inputRef.current?.focus()
            }}
          />
        )}

        <div className={css.composer}>
          <button
            type="button"
            className={`${css.toolBtn} ${emojiOpen ? css.toolOn : ''}`}
            title="字节表情"
            onClick={() => setEmojiOpen((v) => !v)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="8.6" stroke="currentColor" strokeWidth="1.7" />
              <path
                d="M8.5 13.6c.9 1.5 2 2.3 3.5 2.3s2.6-.8 3.5-2.3"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
              <path
                d="M9.3 9.7h.01M14.7 9.7h.01"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className={css.toolBtn}
            title="发送图片"
            disabled={imgBusy || pics.length >= 3}
            onClick={() => fileRef.current?.click()}
          >
            <svg width="17" height="17" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect
                x="1.6"
                y="2.6"
                width="12.8"
                height="10.8"
                rx="2.2"
                stroke="currentColor"
                strokeWidth="1.3"
              />
              <circle cx="5.6" cy="6.1" r="1.2" fill="currentColor" />
              <path
                d="M2.6 12.1l3.2-3.3 2.1 2.1 2.2-2.6 2.5 2.7"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => void pickImages(e.target.files)}
          />
          <input
            ref={inputRef}
            className={css.composerInput}
            value={draft}
            maxLength={500}
            placeholder={imgBusy ? '图片处理中…' : '说点什么…回车发送'}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') sendTopComment()
              if (e.key === 'Escape') setEmojiOpen(false)
            }}
          />
          <button
            type="button"
            className={css.sendBtn}
            disabled={(!draft.trim() && pics.length === 0) || sending || imgBusy}
            onClick={sendTopComment}
          >
            发送
          </button>
        </div>
      </div>
    </div>
  )
}
