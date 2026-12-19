import { useCallback, useEffect, useRef, useState } from 'react'
import { PosterCard } from '../components/PosterCard'
import { Icon } from '../components/Icon'
import { MINE_TABS } from '../app/nav'
import { navigate, useRoute } from '../app/router'
import { useRefreshNonce } from '../app/navStore'
import { isLoggedIn, useAccount } from '../app/accountStore'
import { accountApi, img, type MineItem, type MineList, type SyncState } from '../api'
import { reservedAll } from '../app/reserveStore'
import { HISTORY_EVENT } from '../app/playback'
import css from './pages.module.css'

/** 二级筛选：只有预约分「已上线 / 待上线」，两组是上游分开的接口 */
const RESERVE_SUBS = [
  { key: 'online', label: '已上线' },
  { key: 'offline', label: '待上线' },
] as const
type ReserveSub = (typeof RESERVE_SUBS)[number]['key']

/** 已经接上真实数据的三个 tab（点赞、追剧先不做） */
const FETCHERS: Record<string, (cursor: string, sub: ReserveSub) => Promise<MineList>> = {
  history: (cursor) => accountApi.history(cursor),
  fav: () => accountApi.collect(),
  reserve: (cursor, sub) => accountApi.reserve(sub === 'online', cursor),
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

/** 观看时间：刚刚 / 12 分钟前 / 3 小时前 / 2 天前（旧工程 ago 同款） */
function agoText(ts?: number): string {
  if (!ts) return ''
  const m = Math.floor((Date.now() - ts * 1000) / 60000)
  if (m < 1) return '刚刚'
  if (m < 60) return `${m} 分钟前`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} 小时前`
  return `${Math.floor(h / 24)} 天前`
}

/** 历史副标题：第几集 / 共几集；没看过就只报总集数 */
function epText(it: MineItem): string {
  const n = it.episode ?? 0
  const c = it.episode_cnt ?? 0
  if (n > 0) return c > 0 ? `${n}集/${c}集` : `${n}集`
  return c > 0 ? `共${c}集` : (it.sub ?? '')
}

/** 历史进度：按集数比例，封面底部一条细线 */
function epProgress(it: MineItem): number | undefined {
  const n = it.episode ?? 0
  const c = it.episode_cnt ?? 0
  if (n <= 0 || c <= 0) return undefined
  return Math.min(1, n / c)
}

/** 本机预约只存了「预计12月22日上线」这种文案，拆回时间戳给列表用 */
function noteToTs(note?: string): number | undefined {
  const m = note?.match(/(\d{1,2})月(\d{1,2})日/)
  if (!m) return undefined
  const now = new Date()
  const dt = new Date(now.getFullYear(), Number(m[1]) - 1, Number(m[2]))
  // 已经过了的日子算明年（预约的都是未来档期）
  if (dt.getTime() < now.getTime() - 86400000) dt.setFullYear(now.getFullYear() + 1)
  return Math.floor(dt.getTime() / 1000)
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
  /** 预约分组：已上线 / 待上线（各是一份独立列表） */
  const [sub, setSub] = useState<ReserveSub>('online')
  /** 自动落组只做一次：用户自己点「已上线」时不许再把他弹回去 */
  const autoSubbed = useRef(false)
  /** 账号同步：上次拉取时间 / 待推队列 / 每类条数 */
  const [sync, setSync] = useState<SyncState | null>(null)
  const [syncBusy, setSyncBusy] = useState(false)
  const [toast, setToast] = useState('')
  /** 预约两组的总数，上游在首屏给的 */
  const [resvTotal, setResvTotal] = useState<{ online: number; offline: number }>({
    online: 0,
    offline: 0,
  })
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
    async (key: string, next: string, replace: boolean, group: ReserveSub) => {
      const fetcher = FETCHERS[key]
      if (!fetcher) {
        setItems([])
        setReason('')
        return
      }
      setLoading(true)
      try {
        const page = await fetcher(next, group)
        let list = page.items ?? []
        // 待上线第一页：把本机预约的剧补在最前面（上游还没有这条，只能本地兜底）
        if (key === 'reserve' && group === 'offline' && replace) {
          const seen = new Set(list.map((it) => it.series_id))
          const local = Object.entries(reservedAll())
            .filter(([id]) => !seen.has(id))
            .sort((a, b) => b[1].at - a[1].at)
            .map(([id, it]) => ({
              series_id: id,
              title: it.title,
              cover: it.cover,
              sub: it.note || '已预约',
              publish_at: noteToTs(it.note),
              online: false,
            }))
          list = [...local, ...list]
        }
        setItems((prev) => (replace ? list : [...prev, ...list]))
        setCursor(page.cursor ?? '')
        setHasMore(Boolean(page.has_more) && Boolean(page.cursor))
        setReason(page.reason ?? '')
        if (typeof page.online_total === 'number' || typeof page.offline_total === 'number') {
          const online = page.online_total ?? 0
          const offline = page.offline_total ?? 0
          setResvTotal({ online, offline })
          // 默认落在「已上线」，但这个账号通常是空的：只要待上线有货就自动落过去
          if (!autoSubbed.current && key === 'reserve' && online === 0 && offline > 0) {
            autoSubbed.current = true
            setSub('offline')
          }
        }
      } catch (e) {
        setReason(e instanceof Error ? e.message : String(e))
      } finally {
        setLoading(false)
      }
    },
    [],
  )

  // 同步快照：登录后每次进我的页（含手动刷新）读一次，不主动拉云端，省流量
  useEffect(() => {
    if (!loggedIn) {
      setSync(null)
      return
    }
    let alive = true
    void accountApi
      .syncState()
      .then((st) => {
        if (alive) setSync(st)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [loggedIn, nonce])

  // 手动同步：先拉云端，再把当前这一栏重新取一遍（列表才是云端的）
  const doSync = useCallback(async () => {
    if (syncBusy) return
    setSyncBusy(true)
    try {
      const st = await accountApi.syncRefresh()
      setSync(st)
      await load(tab, '', true, sub)
      setToast('已和红果云端同步')
    } catch {
      setToast('同步失败，稍后再试')
    } finally {
      setSyncBusy(false)
      window.setTimeout(() => setToast(''), 2200)
    }
  }, [syncBusy, tab, sub, load])

  /** 上次同步：刚刚 / N 分钟前 / N 小时前 / N 天前 */
  const syncAgo = (() => {
    if (!sync) return '读取中'
    if (!sync.logged_in) return '未登录'
    if (!sync.last_pull) return '还没同步过'
    const sec = Math.max(0, Date.now() / 1000 - sync.last_pull)
    if (sec < 60) return '刚刚'
    if (sec < 3600) return `${Math.round(sec / 60)} 分钟前`
    if (sec < 86400) return `${Math.round(sec / 3600)} 小时前`
    return `${Math.round(sec / 86400)} 天前`
  })()

  const syncPending = (sync?.pending ?? 0) + (sync?.pending_local ?? 0)

  // 切 tab / 切预约分组 / 重新点导航 / 登录态变化都要重拉
  useEffect(() => {
    setItems([])
    setCursor('')
    setHasMore(false)
    setReason('')
    void load(tab, '', true, sub)
  }, [tab, sub, nonce, load])

  // 从播放页返回：静默刷新历史（不清空当前列表，避免闪骨架）
  useEffect(() => {
    const onChanged = () => {
      if (tab !== 'history') return
      void load('history', '', true, sub)
    }
    window.addEventListener(HISTORY_EVENT, onChanged)
    return () => window.removeEventListener(HISTORY_EVENT, onChanged)
  }, [tab, sub, load])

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
              <div className={css.nameRow}>
                <div className={css.name}>{loggedIn ? name : '未登录'}</div>
                {loggedIn && (
                  <div className={css.syncInline}>
                    <button
                      className={css.syncBtn}
                      onClick={() => void doSync()}
                      disabled={syncBusy}
                      title="从红果云端拉取收藏、预约、历史、点赞；本机的新改动会排队推回云端"
                    >
                      {syncBusy ? '同步中…' : '同步'}
                    </button>
                    <em className={css.syncAgo}>{syncBusy ? '正在连接云端…' : syncAgo}</em>
                    {!syncBusy && sync?.logged_in && (
                      <em className={syncPending ? css.syncPend : `${css.syncPend} ${css.syncOk}`}>
                        {syncPending ? (
                          <>
                            {sync.pending ? `待推 ${sync.pending}` : ''}
                            {sync.pending && sync.pending_local ? ' · ' : ''}
                            {sync.pending_local ? `仅本机 ${sync.pending_local}` : ''}
                          </>
                        ) : (
                          <>
                            云端已同步
                            <span className={css.syncKinds}>
                              收藏 {sync.kinds?.collect?.total ?? 0} · 预约{' '}
                              {sync.kinds?.reserve?.total ?? 0} · 历史 {sync.kinds?.history?.total ?? 0}
                            </span>
                          </>
                        )}
                      </em>
                    )}
                  </div>
                )}
              </div>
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
        {toast && <div className={css.toast}>{toast}</div>}

        <div className={css.mineBody}>
          {tab === 'reserve' && FETCHERS.reserve && (
            <div className={css.subs}>
              {RESERVE_SUBS.map((sb) => {
                const n = sb.key === 'online' ? resvTotal.online : resvTotal.offline
                return (
                  <button
                    key={sb.key}
                    className={sub === sb.key ? `${css.sub} ${css.subOn}` : css.sub}
                    onClick={() => setSub(sb.key)}
                  >
                    {sb.label}
                    {n > 0 && <em>{n}</em>}
                  </button>
                )
              })}
            </div>
          )}
          {!FETCHERS[tab] ? (
            <div className={css.state}>
              <p className={css.stateText}>「{MINE_TABS.find((t) => t.key === tab)?.label}」还没接数据</p>
            </div>
          ) : items.length === 0 && !loading ? (
            <div className={css.state}>
              <p className={css.stateText}>
                {loggedIn
                  ? reason ||
                    (tab === 'reserve' && sub === 'online'
                      ? '预约的剧还没上线，去「待上线」看看'
                      : EMPTY_TEXT[tab]) ||
                    '还没有内容'
                  : '还没登录，点右上角「登录」扫码，历史、收藏、预约会同步到这里'}
              </p>
            </div>
          ) : (
            <div className={css.grid}>
              {items.map((it, i) => (
                <PosterCard
                  key={`${it.series_id ?? it.title}-${i}`}
                  title={it.title}
                  foot={tab === 'reserve' ? it.rec_text : undefined}
                  subRight={tab === 'history' ? agoText(it.watched_at) : undefined}
                  progress={tab === 'history' ? epProgress(it) : undefined}
                  subtitle={
                    tab === 'history'
                      ? epText(it)
                      : tab !== 'reserve'
                      ? it.sub
                      : it.online
                        ? (it.categories ?? []).slice(0, 2).join(' · ') || '已上线'
                        : publishText(it.publish_at)
                  }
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
            <button className={css.moreBtn} onClick={() => void load(tab, cursor, false, sub)}>
              加载更多
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
