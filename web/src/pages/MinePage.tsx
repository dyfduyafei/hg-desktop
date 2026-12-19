import { useCallback, useEffect, useState } from 'react'
import { PosterCard } from '../components/PosterCard'
import { Icon } from '../components/Icon'
import { MINE_TABS } from '../app/nav'
import { navigate, useRoute } from '../app/router'
import { useRefreshNonce } from '../app/navStore'
import { isLoggedIn, useAccount } from '../app/accountStore'
import { accountApi, img, type MineItem, type MineList } from '../api'
import css from './pages.module.css'

/** 已经接上真实数据的三个 tab（点赞、追剧先不做） */
const FETCHERS: Record<string, (cursor: string) => Promise<MineList>> = {
  history: (cursor) => accountApi.history(cursor),
  fav: () => accountApi.collect(),
  reserve: () => accountApi.reserve(),
}

const EMPTY_TEXT: Record<string, string> = {
  history: '还没有观看记录',
  fav: '还没有收藏',
  reserve: '还没有预约',
  like: '还没有点赞过的剧',
  follow: '还没有追剧记录',
}

/** 预约项的上线日：「12月25日」，不显示年份 */
function dayText(ts: number): string {
  const d = new Date(ts * 1000)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

/** 上游给的档期有一半已经过期，还写「预计」会显得假，过期的直接标待定 */
function publishText(ts?: number): string {
  if (!ts) return '即将上线'
  const d = dayText(ts)
  return ts * 1000 >= Date.now() ? `${d}上线` : `原定 ${d}，待定`
}

/** 我的页：账号区 + 吸顶 tab + 网格。整个分组常驻，切 tab 不重建。 */
export function MinePage() {
  const route = useRoute()
  const tab = route.segments[1] ?? 'history'
  const nonce = useRefreshNonce('mine')


  const loggedIn = useAccount(isLoggedIn)
  const profile = useAccount((s) => s.profile)
  const logout = useAccount((s) => s.logout)
  const ready = useAccount((s) => s.ready)

  const [items, setItems] = useState<MineItem[]>([])
  const [cursor, setCursor] = useState('')
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [reason, setReason] = useState('')
  /** series_id → real / cartoon / ai / unknown（上游不给，得按 id 回查） */
  const [kindOf, setKindOf] = useState<Record<string, string>>({})

  /** 退出登录后把列表清空，回到未登录的空白态 */
  const clearList = () => {
    setItems([])
    setCursor('')
    setHasMore(false)
    setReason('')
  }

  const load = useCallback(
    async (key: string, next: string, replace: boolean) => {
      const fetcher = FETCHERS[key]
      if (!fetcher) {
        setItems([])
        setReason('')
        return
      }
      setLoading(true)
      try {
        const page = await fetcher(next)
        const list = page.items ?? []
        setItems((prev) => (replace ? list : [...prev, ...list]))
        setCursor(page.cursor ?? '')
        setHasMore(Boolean(page.has_more) && Boolean(page.cursor))
        setReason(page.reason ?? '')
      } catch (e) {
        setReason(e instanceof Error ? e.message : String(e))
      } finally {
        setLoading(false)
      }
    },
    [],
  )

  // 切 tab / 重新点导航 / 登录态变化都要重拉
  useEffect(() => {
    setItems([])
    setCursor('')
    setHasMore(false)
    void load(tab, '', true)
  }, [tab, nonce, load])

  // 分类标签：历史里只带 ai 标记，其余的按 id 批量问一次，结果留在本地不重复问
  useEffect(() => {
    const ids = Array.from(
      new Set(
        items
          .filter((it) => it.series_id && it.kind !== 'ai' && !kindOf[it.series_id!])
          .map((it) => it.series_id as string),
      ),
    ).slice(0, 120)
    if (!ids.length) return
    let alive = true
    void accountApi
      .mineKinds(ids)
      .then((r) => {
        if (alive) setKindOf((prev) => ({ ...prev, ...(r.kinds ?? {}) }))
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
    // kindOf 只做去重判断，不进依赖，免得自己触发自己
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  /** 红果 App 只有「真人剧 / AI剧」两档：AI 短剧和 AI 漫剧都算 AI剧 */
  const kindBadge = (it: MineItem): { text: string; ai: boolean } | undefined => {
    if (tab !== 'history' && tab !== 'fav') return undefined
    const k = it.kind || (it.series_id ? kindOf[it.series_id] : '') || ''
    if (k === 'real') return { text: '真人剧', ai: false }
    if (k) return { text: 'AI剧', ai: true }
    return undefined
  }

  const name = profile?.nickname || profile?.red_id || '红果用户'
  const avatar = img(profile?.avatar)

  return (
    <div className={css.page}>
      <div className="scroll-area" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <div className={css.mineSticky}>
          <div className={css.profile}>
            {loggedIn && avatar ? (
              <img className={css.avatarImg} src={avatar} alt="" draggable={false} />
            ) : (
              <span className={css.avatarLg}>
                <Icon name="user" size={32} />
              </span>
            )}
            <div className={css.profileText}>
              <div className={css.name}>{loggedIn ? name : '未登录'}</div>
              <div className={css.profileSub}>
                {loggedIn
                  ? profile?.signature || (profile?.red_id ? `红果号 ${profile.red_id}` : '已同步本机')
                  : '登录后同步历史、收藏与追剧进度'}
              </div>
            </div>
            {loggedIn && (
              <button
                className={css.logoutBtn}
                onClick={() => {
                  void logout().then(() => clearList())
                }}
              >
                退出登录
              </button>
            )}
          </div>

          <div className={css.tabs}>
            {MINE_TABS.map((t) => (
              <button
                key={t.key}
                className={`${css.tab} ${tab === t.key ? css.tabOn : ''}`}
                onClick={() => navigate(`/mine/${t.key}`)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className={css.mineBody}>
          {!FETCHERS[tab] ? (
            <div className={css.state}>
              <p className={css.stateText}>「{MINE_TABS.find((t) => t.key === tab)?.label}」还没接数据</p>
            </div>
          ) : items.length === 0 && !loading ? (
            <div className={css.state}>
              <p className={css.stateText}>
                {loggedIn ? reason || EMPTY_TEXT[tab] || '还没有内容' : '还没登录，点右上角「登录」扫码，历史、收藏、预约会同步到这里'}
              </p>
            </div>
          ) : (
            <div className={css.grid}>
              {items.map((it, i) => (
                <PosterCard
                  key={`${it.series_id ?? it.title}-${i}`}
                  title={it.title}
                  subtitle={tab === 'reserve' ? publishText(it.publish_at) : it.sub}
                  badge={kindBadge(it)?.text}
                  badgeKind={kindBadge(it)?.ai ? 'kindAi' : 'kind'}
                  cover={img(it.cover)}
                  hue={(i * 47 + 200) % 360}
                  onClick={() => {
                    if (it.series_id) navigate(`/series/${it.series_id}`)
                  }}
                />
              ))}
            </div>
          )}

          {loading && <p className={css.more}>加载中…</p>}
          {!loading && hasMore && (
            <button className={css.moreBtn} onClick={() => void load(tab, cursor, false)}>
              加载更多
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
