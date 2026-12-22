import { useEffect, useMemo, useRef, useState } from 'react'
import { navigate, useRoute } from '../app/router'
import {
  accountApi,
  api,
  img,
  type CommentItem,
  type Episode,
  type ListItem,
  type SeriesDetail,
} from '../api'
import { actorsByCastName } from '../app/actorIndex'
import { HISTORY_EVENT, loadDuration, loadLastEpisode, loadPosition } from '../app/playback'
import { EmojiText } from '../app/emoji'
import { PosterCard } from '../components/PosterCard'
import { DownloadSheet } from '../components/DownloadSheet'
import { Icon } from '../components/Icon'
import css from './SeriesPage.module.css'

/** 选集按旧工程的口径分组：每 50 集一组，标签是「1-50」这种区间 */
const EP_GROUP = 50

/**
 * 本机预约标记：上游只开放预约列表/取消，没有「添加预约」接口，
 * 未同步到账号的预约只能像旧版一样存在本机（series_id -> 预约时间）。
 */
const LOCAL_RESERVE_KEY = 'hg-reserve'
function readLocalReserve(): Record<string, number> {
  try {
    const raw = localStorage.getItem(LOCAL_RESERVE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, number>) : {}
  } catch {
    return {}
  }
}

/** 演员行里抠上游 actor_ids（有的剧给、有的只给名字，所以整块是尽力而为） */
function actorIdsOf(rows?: { kind?: number; schema?: string }[]): string[] {
  for (const row of rows ?? []) {
    if (!row.schema) continue
    let raw = row.schema
    try {
      raw = decodeURIComponent(raw)
    } catch {
      /* 解不开就按原串匹配 */
    }
    const m = raw.match(/"actor_ids"\s*:\s*\[([^\]]*)\]/)
    if (!m) continue
    const ids = m[1]
      .split(',')
      .map((v) => v.replace(/["'\s]/g, ''))
      .filter(Boolean)
    if (ids.length) return ids
  }
  return []
}

/** 剧评时间：刚刚 / N 分钟前 / N 天前 / M月D日 */
function ago(ts?: number) {
  if (!ts) return ''
  const d = new Date(ts * 1000)
  const diff = (Date.now() - d.getTime()) / 1000
  if (diff < 60) return '刚刚'
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} 天前`
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

function views(n?: number) {
  if (!n) return ''
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`
  return String(n)
}

/**
 * 是否为待上线剧。
 * 注意不能用 /0\s*集/：「全1000集」末尾也包含“0集”，必须取完整数字。
 */
function isUpcomingSeries(
  d: Pick<SeriesDetail, 'right_text' | 'episode_count' | 'play_count' | 'status'>,
  episodeCount: number,
) {
  const textEpisodeCount = d.right_text?.match(/(\d+)\s*集/)?.[1]
  if (textEpisodeCount !== undefined) return Number(textEpisodeCount) === 0

  if (episodeCount > 0 || d.episode_count || d.play_count || d.status === 1) return false
  return true
}

/**
 * 详情页：封面 + 信息 + 选集 + 相关推荐。
 * 数据一次拉齐（主体 / 分集 / 相关），换剧时按 id 重新拉，靠 KeepAlive 保住滚动位置。
 */
export function SeriesPage() {
  const route = useRoute()
  const id = route.segments[1] ?? ''

  const [detail, setDetail] = useState<SeriesDetail | null>(null)
  const [eps, setEps] = useState<Episode[]>([])
  const [related, setRelated] = useState<ListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [epGroup, setEpGroup] = useState(0)
  const [collected, setCollected] = useState<boolean | null>(null)
  const [cast, setCast] = useState<{ name: string; avatar?: string; uid?: string }[]>([])
  const [reviews, setReviews] = useState<CommentItem[]>([])
  const [revTotal, setRevTotal] = useState(0)
  const [revCursor, setRevCursor] = useState('')
  const [revHasMore, setRevHasMore] = useState(false)
  const [revBusy, setRevBusy] = useState(false)
  const [revOpen, setRevOpen] = useState<Record<string, boolean>>({})
  // null = 还没加载（猜你喜欢是重接口，首屏后才拉）；[] = 加载完但为空
  const [guess, setGuess] = useState<ListItem[] | null>(null)
  // 页签跟旧工程一致：选集（含演员/相关推荐）/ 剧评 / 猜你喜欢
  const [dTab, setDTab] = useState<'eps' | 'reviews' | 'guess'>('eps')
  const [busy, setBusy] = useState(false)
  const [dlOpen, setDlOpen] = useState(false)
  // 待上线剧从预约列表匹配到的期待文案（如「947万期待」）与档期
  const [reserveText, setReserveText] = useState('')
  const [reserveAt, setReserveAt] = useState<number | undefined>(undefined)
  // remoteItemId：账号里真实存在的预约条目 id（可取消）；localRsv：仅本机标记
  const [remoteItemId, setRemoteItemId] = useState('')
  const [localRsv, setLocalRsv] = useState(false)
  const [rsvBusy, setRsvBusy] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  // 主按钮续播集：进页面读一次；从播放页返回（历史变更事件）或 pageshow 时刷新
  const [resumeEp, setResumeEp] = useState(0)
  // 仅用于从播放页返回后触发选集格进度条重读 localStorage
  const [, setProgTick] = useState(0)
  useEffect(() => {
    const read = () => {
      const local = loadLastEpisode(id)
      const qs = window.location.hash.split('?')[1] || ''
      const cloud = Number(new URLSearchParams(qs).get('ep')) || 0
      // 本机最近播放优先；本机尚无记录时用历史页带入的云端集号
      setResumeEp(local > 0 ? local : cloud)
      setProgTick((t) => t + 1)
    }
    read()
    window.addEventListener(HISTORY_EVENT, read)
    window.addEventListener('pageshow', read)
    return () => {
      window.removeEventListener(HISTORY_EVENT, read)
      window.removeEventListener('pageshow', read)
    }
  }, [id])

  useEffect(() => {
    if (!id) return
    let alive = true
    setLoading(true)
    setErr('')
    setEpGroup(0)
    setCollected(null)
    setDetail(null)
    setEps([])
    setRelated([])
    setCast([])
    setReviews([])
    setRevTotal(0)
    setRevCursor('')
    setRevHasMore(false)
    setGuess(null)
    setDTab('eps')
    setReserveText('')
    setReserveAt(undefined)
    setRemoteItemId('')
    setLocalRsv(Boolean(readLocalReserve()[id]))
    // 换剧时回到顶部，别沿用上一部剧的滚动位置
    scrollRef.current?.scrollTo({ top: 0 })

    void (async () => {
      try {
        const [d, e, r, c] = await Promise.all([
          api.series(id),
          api.episodes(id).catch(() => ({ items: [] as Episode[] })),
          api.related(id).catch(() => ({ items: [] as ListItem[] })),
          api.comments(id, '', 8).catch(() => null),
        ])
        if (!alive) return
        setDetail(d)
        setEps(e.items ?? [])
        setRelated((r.items ?? []).slice(0, 12))
        if (c) {
          setReviews(c.items ?? [])
          setRevTotal(c.total ?? (c.items ?? []).length)
          setRevCursor(c.cursor ?? '')
          setRevHasMore(Boolean(c.has_more && c.cursor))
        }
        setLoading(false)

        // 待上线剧：上游没有单剧预约统计接口，从「我的预约-待上线」里按 id 匹配期待人数。
        const epItems = e.items ?? []
        const isUpcoming = isUpcomingSeries(d, epItems.length)
        if (isUpcoming) {
          void (async () => {
            let cursor = ''
            for (let page = 0; page < 5 && alive; page++) {
              const r = await accountApi.reserve(false, cursor).catch(() => null)
              if (!r || !alive) return
              const hit = (r.items || []).find(
                (it) => it.series_id === id || it.item_id === id,
              )
              if (hit) {
                setReserveText(hit.rec_text || '')
                setReserveAt(hit.publish_at)
                // 取消预约必须用预约条目 id；待上线条目通常与 series_id 相同，兜底用当前 id
                setRemoteItemId(hit.item_id || hit.series_id || id)
                return
              }
              if (!r.has_more || !r.cursor) break
              cursor = r.cursor
            }
          })()
        }

        // 「猜你喜欢」复用首页聚合接口，上游要 ~3s，且不在默认页签：
        // 首屏（标题/选集/相关/剧评）渲染后再异步拉，不挡 loading。
        void api
          .discover()
          .then((feed) => {
            if (alive) {
              setGuess((feed.items ?? []).filter((it) => it.id !== id).slice(0, 6))
            }
          })
          .catch(() => {
            if (alive) setGuess([])
          })

        // 演员头像两条路（跟旧工程一样）：
        // 1) 详情 rows 里有 actor_ids → 批量问 /api/actors 拿头像；
        // 2) 没有 id 就按名字搜人（上游会把演员本人作为一条搜索结果给出来），再换头像。
        const names = (d.cast ?? []).map((n) => n.trim()).filter(Boolean)
        const ids = actorIdsOf(d.rows)
        // 上游对没有头像的演员会给同一张 /novel-static/ 占位图，用了反而像 bug
        const clean = (av?: string) => (av && !av.includes('/novel-static/') ? av : undefined)
        const byName: Record<string, { avatar?: string; uid?: string }> = {}
        if (ids.length) {
          try {
            const res = await api.actors(ids)
            const byId = new Map((res.items ?? []).map((a) => [a.id, a]))
            ids.forEach((aid, i) => {
              const hit = byId.get(aid)
              const av = clean(hit?.avatar)
              // 有些剧的 actor_ids 是没资料的占位号（名字是「用户76759999」这种），不能当真
              if (!av || !names[i] || /^用户\d+$/.test(hit?.name ?? '')) return
              byName[names[i]] = { avatar: av, uid: aid }
            })
          } catch {
            /* 拿不到就走演员榜兜底 */
          }
        }
        if (names.some((n) => !byName[n])) {
          try {
            const byNameHit = await actorsByCastName(
              names.filter((n) => !byName[n]),
              id,
              d.title ?? '',
            )
            for (const [n, hit] of byNameHit) if (!byName[n]) byName[n] = hit
          } catch {
            /* 取不到就只显示首字头像 */
          }
        }
        if (!alive) return
        setCast(names.map((n) => ({ name: n, avatar: byName[n]?.avatar, uid: byName[n]?.uid })))
      } catch (e) {
        if (!alive) return
        setErr(e instanceof Error ? e.message : String(e))
        setLoading(false)
      }
    })()

    // 收藏态：本地收藏列表里能查到就是已收藏
    void (async () => {
      try {
        const list = await accountApi.collect()
        if (!alive) return
        setCollected((list.items ?? []).some((it) => it.series_id === id))
      } catch {
        if (alive) setCollected(null)
      }
    })()

    return () => {
      alive = false
    }
  }, [id])

  // 选集分组：50 集一组，标签「1-50」「51-100」…（跟旧工程一致）
  const epGroups = useMemo(() => {
    const out: { label: string; start: number; items: typeof eps }[] = []
    for (let i = 0; i < eps.length; i += EP_GROUP) {
      out.push({
        label: `${i + 1}-${Math.min(i + EP_GROUP, eps.length)}`,
        start: i,
        items: eps.slice(i, i + EP_GROUP),
      })
    }
    return out
  }, [eps])
  // 换剧时把分组复位；数据变短（比如切到只有 60 集的剧）时也别卡在空分组上
  useEffect(() => {
    setEpGroup(0)
  }, [id])
  const curGroup = epGroups[epGroup] ?? epGroups[0]
  const shown = curGroup?.items ?? eps

  /** 单集观看百分比（0 = 无有效进度），口径对齐旧版 EpProg：≥95% 视为看完 */
  const epPct = (ep: Episode): number => {
    const t = loadPosition(ep.id)
    const d = loadDuration(ep.id)
    if (!t || !d) return 0
    const pct = (t / d) * 100
    return pct <= 0.5 ? 0 : Math.min(100, pct)
  }

  const play = (n = 1) => navigate(`/play/${id}/${n}`)

  const moreReviews = async () => {
    if (revBusy || !revHasMore) return
    setRevBusy(true)
    try {
      const page = await api.comments(id, revCursor, 20)
      setReviews((prev) => {
        const seen = new Set(prev.map((x) => x.id))
        return [...prev, ...(page.items ?? []).filter((x) => !seen.has(x.id))]
      })
      setRevCursor(page.cursor ?? '')
      setRevHasMore(Boolean(page.has_more && page.cursor))
      if (page.total) setRevTotal(page.total)
    } catch {
      setRevHasMore(false)
    } finally {
      setRevBusy(false)
    }
  }

  const toggleCollect = async () => {
    if (collected === null || busy) return
    setBusy(true)
    const next = !collected
    setCollected(next)
    try {
      await accountApi.collectSet(id, next, {
        title: detail?.title,
        cover: detail?.cover_url,
        episode_cnt: detail?.episode_count,
      })
    } catch {
      setCollected(!next)
    } finally {
      setBusy(false)
    }
  }

  // 已预约 = 账号真实预约命中，或本机标记。真实预约走取消接口；本机标记只改 localStorage。
  const reserved = Boolean(remoteItemId) || localRsv
  const toggleReserve = async () => {
    if (rsvBusy) return
    if (remoteItemId) {
      const itemId = remoteItemId
      setRsvBusy(true)
      // 乐观移除；失败把条目 id 还回来
      setRemoteItemId('')
      setLocalRsv(false)
      try {
        await accountApi.reserveCancel(itemId, id)
      } catch {
        setRemoteItemId(itemId)
      } finally {
        setRsvBusy(false)
      }
      return
    }
    setLocalRsv((v) => {
      const next = !v
      const map = readLocalReserve()
      if (next) map[id] = Date.now()
      else delete map[id]
      try {
        localStorage.setItem(LOCAL_RESERVE_KEY, JSON.stringify(map))
      } catch {
        /* 隐私模式等写不进去时，至少保留本次内存态 */
      }
      return next
    })
  }

  if (loading) {
    return (
      <div className={css.page}>
        <div className={css.scroll}>
          <button
            className={css.back}
            onClick={() => window.history.back()}
            aria-label="返回"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
              <path
                d="M15 5l-7 7 7 7"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          {/* 首屏骨架：左海报 + 右信息，下方页签与选集格，尺寸对齐真实布局 */}
          <section className={css.hero}>
            <div className={`${css.poster} ${css.sk}`} />
            <div className={css.info}>
              <i className={`${css.sk} ${css.skTitle}`} />
              <div className={css.skTags}>
                {[52, 66, 58, 48].map((w) => (
                  <i key={w} className={`${css.sk} ${css.skTag}`} style={{ width: w }} />
                ))}
              </div>
              <i className={`${css.sk} ${css.skStats}`} />
              <div className={css.skDesc}>
                <i className={`${css.sk} ${css.skLine}`} />
                <i className={`${css.sk} ${css.skLine}`} style={{ width: '97%' }} />
                <i className={`${css.sk} ${css.skLine}`} style={{ width: '68%' }} />
              </div>
              <i className={`${css.sk} ${css.skCast}`} />
              <div className={css.skActions}>
                <i className={`${css.sk} ${css.skBtn}`} style={{ width: 158 }} />
                <i className={`${css.sk} ${css.skBtn}`} style={{ width: 88 }} />
              </div>
            </div>
          </section>

          <div className={css.skTabs}>
            <i className={`${css.sk} ${css.skTab}`} />
            <i className={`${css.sk} ${css.skTab}`} style={{ width: 58 }} />
            <i className={`${css.sk} ${css.skTab}`} style={{ width: 74 }} />
          </div>

          <section className={css.section}>
            <div className={css.secHead}>
              <i className={`${css.sk} ${css.skSecTitle}`} />
              <i className={`${css.sk} ${css.skSecMeta}`} />
            </div>
            <div className={css.epGrid}>
              {Array.from({ length: 30 }).map((_, i) => (
                <i key={i} className={`${css.sk} ${css.skEp}`} />
              ))}
            </div>
          </section>
        </div>
      </div>
    )
  }

  if (err || !detail) {
    return (
      <div className={css.page}>
        <div className={css.scroll}>
          <p className={css.state}>详情没拉到：{err || '空数据'}</p>
          <button className={css.backBtn} onClick={() => navigate('/discover')}>
            回刷剧
          </button>
        </div>
      </div>
    )
  }

  // 点赞：剧详情不回填剧级 digg，取各集最高点赞（首集通常即官方标题旁的计数口径）。
  const likeCount = eps.reduce((m, e) => Math.max(m, e.digg_count || 0), 0)
  // 待上线：明确是 0 集，或无集数/播放量/已上线状态时才展示预约与档期。
  const upcoming = isUpcomingSeries(detail, eps.length)
  const reserveNum = (() => {
    const m = reserveText.match(/([\d.]+)\s*(万|亿|w|W)?/)
    if (!m) return reserveText
    const unit = m[2] === 'w' || m[2] === 'W' ? '万' : m[2] || ''
    return `${m[1]}${unit}`
  })()
  const reserveDate = reserveAt
    ? (() => {
        const d = new Date(reserveAt * 1000)
        return `${d.getMonth() + 1}月${d.getDate()}日`
      })()
    : ''
  const statParts: string[] = []
  if (!upcoming) {
    if (detail.heat) statParts.push(`热度 ${views(detail.heat)}`)
    if (detail.play_count) statParts.push(`播放 ${views(detail.play_count)}`)
    if (detail.follow_count) statParts.push(`收藏量 ${views(detail.follow_count)}`)
    if (likeCount) statParts.push(`点赞量 ${views(likeCount)}`)
  }

  // 待上线剧没有正片：隐藏「选集」页签；若当前停在选集（进详情的默认页签），
  // 实际渲染落到「猜你喜欢」，避免出现空的选集区块。
  const tabDefs = [
    ['eps', '选集'],
    ['reviews', '剧评'],
    ['guess', '猜你喜欢'],
  ] as const
  const visibleTabs = tabDefs.filter(([k]) => !(upcoming && k === 'eps'))
  const effTab: (typeof tabDefs)[number][0] =
    upcoming && dTab === 'eps' ? 'guess' : dTab

  return (
    <div className={css.page}>
      <div className={css.scroll} ref={scrollRef}>
        <button
          className={css.back}
          onClick={() => window.history.back()}
          aria-label="返回"
        >
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
            <path
              d="M15 5l-7 7 7 7"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        {/* 主体：左封面右信息 */}
        <section className={css.hero}>
          <div className={css.poster}>
            {detail.cover_url && <img src={img(detail.cover_url)} alt="" draggable={false} />}
          </div>

          <div className={css.info}>
            <h1 className={css.title}>{detail.title}</h1>

            <div className={css.tags}>
              {(detail.cats ?? []).map((c) => (
                <span key={c} className={css.tag}>
                  {c}
                </span>
              ))}
              {detail.right_text && <span className={css.tagSoft}>{detail.right_text}</span>}
            </div>

            {upcoming ? (
              <p className={css.stats}>
                {reserveNum ? (
                  <>
                    <span className={css.statsHot}>{reserveNum}</span> 人预约
                  </>
                ) : (
                  <span className={css.statsHot}>即将上线</span>
                )}
                {reserveDate ? ` · 预计 ${reserveDate} 上线` : ''}
              </p>
            ) : (
              <p className={css.stats}>{statParts.join(' · ')}</p>
            )}

            <p className={css.desc}>{detail.description}</p>

            {detail.cast?.length ? (
              <p className={css.cast}>
                <span>{detail.cast_label || '主演'}：</span>
                {detail.cast.join(' / ')}
              </p>
            ) : null}

            <div className={css.actions}>
              <button
                className={css.playBtn}
                onClick={() => play(resumeEp > 1 ? resumeEp : 1)}
                disabled={upcoming}
                aria-disabled={upcoming}
              >
                {upcoming
                  ? '待上线 · 暂无剧集'
                  : resumeEp > 1
                    ? `▶ 继续播放 第 ${resumeEp} 集`
                    : '▶ 播放第 1 集'}
              </button>
              {upcoming && (
                <button
                  className={`${css.rsvBtn} ${reserved ? css.rsvOn : ''}`}
                  onClick={() => void toggleReserve()}
                  disabled={rsvBusy}
                  aria-pressed={reserved}
                >
                  {rsvBusy ? '处理中…' : reserved ? '已预约' : '预约'}
                </button>
              )}
              <button
                className={`${css.ghostBtn} ${collected ? css.ghostOn : ''}`}
                onClick={() => void toggleCollect()}
                disabled={collected === null || busy}
              >
                {collected ? '已收藏' : '收藏'}
              </button>
            </div>
          </div>
        </section>

        {/* 页签：选集 / 剧评 / 猜你喜欢，跟旧工程一样在简介下面切块；待上线不显示选集 */}
        <div className={css.tabs}>
          {visibleTabs.map(([k, label]) => (
            <button
              key={k}
              className={effTab === k ? `${css.tab} ${css.tabOn}` : css.tab}
              onClick={() => setDTab(k)}
            >
              {label}
              {k === 'reviews' && revTotal > 0 && <i className={css.tabNum}>{revTotal}</i>}
            </button>
          ))}
        </div>

        {effTab === 'eps' && (
          <>
            {eps.length > 0 ? (
              <section className={css.section}>
                <div className={css.secHead}>
                  <h2 className={css.secTitle}>选集</h2>
                  <span className={css.secMeta}>共 {eps.length} 集</span>
                  <button className={css.dlEntry} onClick={() => setDlOpen(true)}>
                    <Icon name="downloads" size={14} />
                    下载
                  </button>
                </div>
                {epGroups.length > 1 && (
                  <div className={css.epGroups}>
                    {epGroups.map((g, gi) => (
                      <button
                        key={g.label}
                        className={gi === epGroup ? `${css.epGroup} ${css.epGroupOn}` : css.epGroup}
                        onClick={() => setEpGroup(gi)}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                )}
                <div className={css.epGrid}>
                  {shown.map((ep) => {
                    const pct = epPct(ep)
                    const active = resumeEp === ep.number
                    return (
                      <button
                        key={ep.id}
                        className={active ? `${css.ep} ${css.epOn}` : css.ep}
                        onClick={() => play(ep.number)}
                      >
                        <span className={css.epNum}>{ep.number}</span>
                        {pct > 0 && (
                          <i
                            className={
                              pct >= 95 ? `${css.epProg} ${css.epProgDone}` : css.epProg
                            }
                            style={{ width: `${pct}%` }}
                          />
                        )}
                      </button>
                    )
                  })}
                </div>
              </section>
            ) : (
              <p className={css.state}>剧集还没上线，上线后会出现在这里</p>
            )}

            {related.length > 0 && (
              <section className={css.section}>
                <div className={css.secHead}>
                  <h2 className={css.secTitle}>相关推荐</h2>
                </div>
                <div className={css.grid}>
                  {related.map((it, i) => (
                    <PosterCard
                      key={`${it.id ?? it.title}-${i}`}
                      title={it.title}
                      subtitle={it.episode_count ? `全${it.episode_count}集` : undefined}
                      cover={img(it.cover_url)}
                      hue={(i * 37 + 200) % 360}
                      onClick={() => navigate(`/series/${it.id}`)}
                    />
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {effTab === 'reviews' && (
          <>
            {/* 演员：名字来自详情，头像尽量用上游 actor_ids 补；归到剧评页签 */}
            {cast.length > 0 && (
              <section className={css.section}>
                <div className={css.secHead}>
                  <h2 className={css.secTitle}>演员</h2>
                  <span className={css.secMeta}>{detail.cast_label || '主演'}</span>
                </div>
                <div className={css.castRow}>
                  {cast.map((c) => (
                    // 认到人的就能点进演员主页；认不到的保持静态，不做假入口
                    <button
                      key={c.name}
                      className={c.uid ? css.castItem : `${css.castItem} ${css.castItemOff}`}
                      onClick={() => c.uid && navigate(`/actor/${c.uid}`)}
                    >
                      <div className={css.castAva}>
                        {c.avatar ? (
                          <img src={img(c.avatar)} alt="" />
                        ) : (
                          <span>{c.name.slice(0, 1)}</span>
                        )}
                      </div>
                      <span className={css.castName}>{c.name}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section className={css.section}>
            {reviews.length === 0 ? (
              <p className={css.state}>还没有剧评</p>
            ) : (
              <div className={css.reviews}>
                {reviews.map((c) => {
                  const long = (c.text ?? '').length > 120
                  const open = Boolean(revOpen[c.id])
                  return (
                    <div key={c.id} className={css.review}>
                      <div className={css.revAva}>
                        {c.avatar ? (
                          <img src={img(c.avatar)} alt="" />
                        ) : (
                          <span>{(c.user || '匿').slice(0, 1)}</span>
                        )}
                      </div>
                      <div className={css.revMain}>
                        <div className={css.revHead}>
                          <span className={css.revUser}>{c.user || '匿名'}</span>
                          <span className={css.revTime}>{ago(c.created_at)}</span>
                        </div>
                        <p className={long && !open ? `${css.revText} ${css.revClamp}` : css.revText}>
                          <EmojiText text={c.text} />
                        </p>
                        {long && (
                          <button
                            className={css.revToggle}
                            onClick={() => setRevOpen((prev) => ({ ...prev, [c.id]: !open }))}
                          >
                            {open ? '收起' : '展开'}
                          </button>
                        )}
                        <div className={css.revMeta}>
                          <span>赞 {c.likes || 0}</span>
                          {c.replies ? <span>回复 {c.replies}</span> : null}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
            {revHasMore && (
              <button className={css.moreBtn} disabled={revBusy} onClick={() => void moreReviews()}>
                {revBusy ? '加载中…' : '查看更多剧评'}
              </button>
            )}
            </section>
          </>
        )}

        {effTab === 'guess' && (
          <section className={css.section}>
            {guess === null ? (
              <p className={css.state}>推荐加载中…</p>
            ) : guess.length === 0 ? (
              <p className={css.state}>还没有推荐</p>
            ) : (
              <div className={css.grid}>
                {guess.map((it, i) => (
                  <PosterCard
                    key={`${it.id ?? it.title}-g${i}`}
                    title={it.title}
                    subtitle={it.episode_count ? `全${it.episode_count}集` : undefined}
                    cover={img(it.cover_url)}
                    hue={(i * 41 + 120) % 360}
                    onClick={() => navigate(`/series/${it.id}`)}
                  />
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      <DownloadSheet
        open={dlOpen}
        onClose={() => setDlOpen(false)}
        seriesId={id}
        title={detail?.title ?? ''}
        episodes={eps}
        initialIndex={resumeEp > 0 ? resumeEp - 1 : -1}
      />
    </div>
  )
}
