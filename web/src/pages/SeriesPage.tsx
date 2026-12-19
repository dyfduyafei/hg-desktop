import { useEffect, useMemo, useRef, useState } from 'react'
import { navigate, useRoute } from '../app/router'
import { accountApi, api, img, type Episode, type ListItem, type SeriesDetail } from '../api'
import { PosterCard } from '../components/PosterCard'
import css from './SeriesPage.module.css'

/** 选集一次铺多少；超过就先给前 120 个，点「展开全部」再放完 */
const EP_PAGE = 120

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
  const [allEps, setAllEps] = useState(false)
  const [collected, setCollected] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!id) return
    let alive = true
    setLoading(true)
    setErr('')
    setAllEps(false)
    setCollected(null)
    setDetail(null)
    setEps([])
    setRelated([])
    // 换剧时回到顶部，别沿用上一部剧的滚动位置
    scrollRef.current?.scrollTo({ top: 0 })

    void (async () => {
      try {
        const [d, e, r] = await Promise.all([
          api.series(id),
          api.episodes(id).catch(() => ({ items: [] as Episode[] })),
          api.related(id).catch(() => ({ items: [] as ListItem[] })),
        ])
        if (!alive) return
        setDetail(d)
        setEps(e.items ?? [])
        setRelated((r.items ?? []).slice(0, 12))
        setLoading(false)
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

  const shown = useMemo(() => (allEps ? eps : eps.slice(0, EP_PAGE)), [eps, allEps])

  const play = (n = 1) => navigate(`/play/${id}/${n}`)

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

        {/* 选集 */}
        {eps.length > 0 && (
          <section className={css.section}>
            <div className={css.secHead}>
              <h2 className={css.secTitle}>选集</h2>
              <span className={css.secMeta}>共 {eps.length} 集</span>
            </div>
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
            {!allEps && eps.length > EP_PAGE && (
              <button className={css.moreBtn} onClick={() => setAllEps(true)}>
                展开全部 {eps.length} 集
              </button>
            )}
          </section>
        )}

        {/* 相关推荐 */}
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
      </div>
    </div>
  )
}
