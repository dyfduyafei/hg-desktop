import { useEffect, useMemo, useState } from 'react'
import { api, img, type ActorInfo, type ActorWork, type ActorReview } from '../api'
import { EmojiText } from '../app/emoji'
import { navigate } from '../app/router'
import { PosterCard } from '../components/PosterCard'
import css from './ActorPage.module.css'
import { InfiniteLoader } from '../components/InfiniteLoader'

/** 数字简写：12345 → 1.2万 */
function fmt(n?: number): string {
  if (!n || n <= 0) return '0'
  if (n >= 100000000) return `${(n / 100000000).toFixed(1).replace(/\.0$/, '')}亿`
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`
  return String(n)
}

/** 剧评时间：今天 / N 天前 / N 个月前 */
function ago(ts?: number): string {
  if (!ts) return ''
  const t = ts > 1e12 ? ts : ts * 1000
  const d = Math.floor((Date.now() - t) / 86400000)
  if (d <= 0) return '今天'
  if (d < 30) return `${d}天前`
  if (d < 365) return `${Math.floor(d / 30)}个月前`
  return `${Math.floor(d / 365)}年前`
}

/** 10 分制 → 5 颗星 */
function Stars({ score }: { score?: number }) {
  const n = Math.max(0, Math.min(5, Math.round((score ?? 0) / 2)))
  return (
    <span className={css.stars}>
      {[0, 1, 2, 3, 4].map((i) => (
        <i key={i} className={i < n ? `${css.star} ${css.starOn}` : css.star}>
          ★
        </i>
      ))}
    </span>
  )
}

/**
 * 演员主页（/actor/:uid）：资料卡 + 剧作 / 剧评两页。
 * 跟详情页一样，页签是文字页签 + 底部红线，切换不跳页。
 */
export function ActorPage() {
  const uid = window.location.hash.replace(/^#/, '').split('?')[0].split('/').filter(Boolean)[1] ?? ''
  const [info, setInfo] = useState<ActorInfo | null>(null)
  const [works, setWorks] = useState<ActorWork[]>([])
  const [cursor, setCursor] = useState('')
  const [hasMore, setHasMore] = useState(false)
  const [reviews, setReviews] = useState<ActorReview[]>([])
  const [tab, setTab] = useState<'works' | 'reviews'>('works')
  const [revSort, setRevSort] = useState<'new' | 'hot'>('new')
  /** 剧作排序：new=上游原序（最新/相关），hot=按热度降序 */
  const [workSort, setWorkSort] = useState<'new' | 'hot'>('new')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [moreErr, setMoreErr] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!uid) return
    let alive = true
    setLoading(true)
    setErr('')
    setInfo(null)
    setWorks([])
    setReviews([])
    setCursor('')
    setHasMore(false)
    setTab('works')
    setWorkSort('new')
    document.querySelector<HTMLElement>(`.${css.scroll}`)?.scrollTo({ top: 0 })

    void (async () => {
      try {
        const [p, w, rv] = await Promise.all([
          api.actors([uid]),
          api.actorWorks(uid).catch(() => ({ items: [] as ActorWork[], cursor: '', has_more: false })),
          api.actorReviews(uid).catch(() => ({ items: [] as ActorReview[] })),
        ])
        if (!alive) return
        setInfo((p.items ?? [])[0] ?? null)
        setWorks(w.items ?? [])
        setCursor(w.cursor ?? '')
        setHasMore(Boolean(w.has_more))
        setReviews(rv.items ?? [])
        setLoading(false)
      } catch (e) {
        if (!alive) return
        setErr(e instanceof Error ? e.message : String(e))
        setLoading(false)
      }
    })()

    return () => {
      alive = false
    }
  }, [uid])

  const more = async () => {
    if (!cursor || busy) return
    setBusy(true)
    setMoreErr('')
    try {
      const w = await api.actorWorks(uid, cursor)
      setWorks((prev) => {
        const seen = new Set(prev.map((x) => x.series_id))
        return [...prev, ...(w.items ?? []).filter((x) => !x.series_id || !seen.has(x.series_id))]
      })
      setCursor(w.cursor ?? '')
      setHasMore(Boolean(w.has_more))
    } catch {
      setMoreErr('作品加载失败')
    } finally {
      setBusy(false)
    }
  }

  const sortedReviews = useMemo(() => {
    const list = [...reviews]
    if (revSort === 'hot') list.sort((a, b) => (b.digg ?? 0) - (a.digg ?? 0))
    else list.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))
    return list
  }, [reviews, revSort])

  // 剧作没有时间字段：「最新」保持上游原序，「最热」按热度（缺热度时退回播放量）
  const sortedWorks = useMemo(() => {
    if (workSort !== 'hot') return works
    return [...works].sort(
      (a, b) => (b.heat ?? b.plays ?? 0) - (a.heat ?? a.plays ?? 0),
    )
  }, [works, workSort])

  if (loading) {
    return (
      <div className={css.page}>
        <div className={css.scroll}>
          <p className={css.state}>加载中…</p>
        </div>
      </div>
    )
  }

  if (err || !info) {
    return (
      <div className={css.page}>
        <div className={css.scroll}>
          <p className={css.state}>演员资料没拉到：{err || '空数据'}</p>
          <button className={css.backBtn} onClick={() => window.history.back()}>
            返回
          </button>
        </div>
      </div>
    )
  }

  const tags = info.tags ?? []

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

        <section className={css.hero}>
          <div className={css.ava}>
            {info.avatar ? (
              <img src={img(info.avatar)} alt="" draggable={false} />
            ) : (
              <span>{(info.name || '演').slice(0, 1)}</span>
            )}
          </div>
          <div className={css.info}>
            <h1 className={css.name}>
              {info.name}
              {tags.map((t) => (
                <span key={t} className={css.tag}>
                  {t}
                </span>
              ))}
            </h1>
            <p className={css.stats}>
              <b>{fmt(info.followers)}</b>粉丝
              <i>·</i>
              <b>{fmt(info.likes)}</b>获赞
            </p>
            {info.description && <p className={css.desc}>{info.description}</p>}
          </div>
        </section>

        <div className={css.tabs}>
          <button
            className={tab === 'works' ? `${css.tab} ${css.tabOn}` : css.tab}
            onClick={() => setTab('works')}
          >
            剧作{works.length > 0 && <i className={css.tabNum}>{works.length}</i>}
          </button>
          <button
            className={tab === 'reviews' ? `${css.tab} ${css.tabOn}` : css.tab}
            onClick={() => setTab('reviews')}
          >
            剧评{reviews.length > 0 && <i className={css.tabNum}>{reviews.length}</i>}
          </button>
          {tab === 'reviews' && reviews.length > 1 && (
            <div className={css.seg}>
              <button
                className={revSort === 'new' ? `${css.segBtn} ${css.segOn}` : css.segBtn}
                onClick={() => setRevSort('new')}
              >
                最新
              </button>
              <button
                className={revSort === 'hot' ? `${css.segBtn} ${css.segOn}` : css.segBtn}
                onClick={() => setRevSort('hot')}
              >
                最热
              </button>
            </div>
          )}
          {tab === 'works' && works.length > 1 && (
            <div className={css.seg}>
              <button
                className={workSort === 'new' ? `${css.segBtn} ${css.segOn}` : css.segBtn}
                onClick={() => setWorkSort('new')}
              >
                最新
              </button>
              <button
                className={workSort === 'hot' ? `${css.segBtn} ${css.segOn}` : css.segBtn}
                onClick={() => setWorkSort('hot')}
              >
                最热
              </button>
            </div>
          )}
        </div>

        {tab === 'works' &&
          (works.length === 0 ? (
            <p className={css.state}>这位演员还没有剧作</p>
          ) : (
            <>
              <div className={css.grid}>
                {sortedWorks.map((w) => (
                  <PosterCard
                    key={w.series_id || w.title}
                    title={w.title ?? ''}
                    subtitle={[w.episode_count ? `全${w.episode_count}集` : '', w.heat ? `${fmt(w.heat)}热度` : '']
                      .filter(Boolean)
                      .join(' · ')}
                    cover={w.cover_url ? img(w.cover_url) : undefined}
                    onClick={w.series_id ? () => navigate(`/series/${w.series_id}`) : undefined}
                  />
                ))}
              </div>
              <InfiniteLoader
                count={works.length}
                hasMore={hasMore}
                loading={busy}
                error={moreErr}
                onLoad={() => void more()}
                endText={null}
              />
            </>
          ))}

        {tab === 'reviews' &&
          (sortedReviews.length === 0 ? (
            <p className={css.state}>还没有剧评</p>
          ) : (
            <div className={css.reviews}>
              {sortedReviews.map((r) => (
                <button
                  key={r.id}
                  className={css.review}
                  onClick={() => r.series_id && navigate(`/series/${r.series_id}`)}
                >
                  <div className={css.revHead}>
                    <div className={css.revCover}>
                      {r.cover_url && <img src={img(r.cover_url)} alt="" />}
                    </div>
                    <div className={css.revHeadBox}>
                      <p className={css.revTitle}>{r.series_title || '剧集'}</p>
                      <p className={css.revMeta}>
                        <Stars score={r.score} />
                        {r.score_suffix && <span className={css.revSuffix}>{r.score_suffix}</span>}
                      </p>
                    </div>
                  </div>
                  <p className={css.revText}>
                    <EmojiText text={r.text || ''} />
                  </p>
                  <div className={css.revFoot}>
                    <span>{ago(r.created_at)}</span>
                    <span className={css.revLike}>赞 {r.digg ?? 0}</span>
                  </div>
                </button>
              ))}
            </div>
          ))}
      </div>
    </div>
  )
}
