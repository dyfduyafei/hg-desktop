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
import { EmojiText } from '../app/emoji'
import { PosterCard } from '../components/PosterCard'
import css from './SeriesPage.module.css'

/** 选集按旧工程的口径分组：每 50 集一组，标签是「1-50」这种区间 */
const EP_GROUP = 50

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
  const scrollRef = useRef<HTMLDivElement>(null)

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

  if (loading) {
    return (
      <div className={css.page}>
        <div className={css.scroll}>
          <p className={css.state}>加载中…</p>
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

  return (
    <div className={css.page}>
      <div className={css.scroll} ref={scrollRef}>
        <button className={css.back} onClick={() => window.history.back()}>
          ‹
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

            <p className={css.stats}>
              {detail.heat ? `热度 ${views(detail.heat)}` : ''}
              {detail.play_count ? ` · 播放 ${views(detail.play_count)}` : ''}
              {detail.follow_count ? ` · 追剧 ${views(detail.follow_count)}` : ''}
            </p>

            <p className={css.desc}>{detail.description}</p>

            {detail.cast?.length ? (
              <p className={css.cast}>
                <span>{detail.cast_label || '主演'}：</span>
                {detail.cast.join(' / ')}
              </p>
            ) : null}

            <div className={css.actions}>
              <button className={css.playBtn} onClick={() => play(1)}>
                ▶ 播放第 1 集
              </button>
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

        {/* 页签：选集 / 剧评 / 猜你喜欢，跟旧工程一样在简介下面切块 */}
        <div className={css.tabs}>
          {(
            [
              ['eps', '选集'],
              ['reviews', '剧评'],
              ['guess', '猜你喜欢'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              className={dTab === k ? `${css.tab} ${css.tabOn}` : css.tab}
              onClick={() => setDTab(k)}
            >
              {label}
              {k === 'reviews' && revTotal > 0 && <i className={css.tabNum}>{revTotal}</i>}
            </button>
          ))}
        </div>

        {dTab === 'eps' && (
          <>
            {/* 演员：名字来自详情，头像尽量用上游 actor_ids 补 */}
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

            {eps.length > 0 ? (
              <section className={css.section}>
                <div className={css.secHead}>
                  <h2 className={css.secTitle}>选集</h2>
                  <span className={css.secMeta}>共 {eps.length} 集</span>
                </div>
                {epGroups.length > 1 && (
                  <div className={css.epGroups}>
                    {epGroups.map((g, gi) => (
                      <button
                        key={g.label}
                        className={gi === epGroup ? `${css.epGroup} ${css.epGroupOn}` : css.epGroup}
                        onMouseEnter={() => setEpGroup(gi)}
                        onClick={() => setEpGroup(gi)}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                )}
                <div className={css.epGrid}>
                  {shown.map((ep) => (
                    <button key={ep.id} className={css.ep} onClick={() => play(ep.number)}>
                      <span className={css.epNum}>{ep.number}</span>
                      {ep.digg_count ? (
                        <span className={css.epLikes}>♥ {views(ep.digg_count)}</span>
                      ) : null}
                    </button>
                  ))}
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

        {dTab === 'reviews' && (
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
        )}

        {dTab === 'guess' && (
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
    </div>
  )
}
