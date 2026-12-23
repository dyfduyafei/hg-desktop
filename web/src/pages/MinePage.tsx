import { useCallback, useEffect, useRef, useState } from 'react'
import { PosterCard } from '../components/PosterCard'
import { PosterGridSkeleton } from '../components/PosterGridSkeleton'
import { InfiniteLoader } from '../components/InfiniteLoader'
import { Icon } from '../components/Icon'
import { MINE_TABS } from '../app/nav'
import { navigate, useRoute } from '../app/router'
import { useRefreshNonce } from '../app/navStore'
import { isLoggedIn, useAccount } from '../app/accountStore'
import { accountApi, img, triggerSync, type MineItem, type MineList, type SyncState } from '../api'
import { reservedAll } from '../app/reserveStore'
import { HISTORY_EVENT, loadDuration, loadPosition } from '../app/playback'
import css from './pages.module.css'

/** 二级筛选：只有预约分「已上线 / 待上线」，两组是上游分开的接口 */
const RESERVE_SUBS = [
  { key: 'online', label: '已上线' },
  { key: 'offline', label: '待上线' },
] as const
type ReserveSub = (typeof RESERVE_SUBS)[number]['key']

/** 各 tab 对应的云端接口：历史 / 收藏 / 预约 / 点赞 / 追剧(书架) */
const FETCHERS: Record<string, (cursor: string, sub: ReserveSub) => Promise<MineList>> = {
  history: (cursor) => accountApi.history(cursor),
  fav: () => accountApi.collect(),
  reserve: (cursor, sub) => accountApi.reserve(sub === 'online', cursor),
  like: (cursor) => accountApi.like(cursor),
  follow: (cursor) => accountApi.follow(cursor),
}

/** 切到某个 tab 时定向补拉对应的同步快照；追剧(书架)不在快照分类里 */
const TAB_SYNC_KIND: Record<string, 'collect' | 'reserve' | 'history' | 'like' | null> = {
  history: 'history',
  fav: 'collect',
  reserve: 'reserve',
  like: 'like',
  follow: null,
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

/**
 * 历史封面进度（0~1）：
 * 优先用本机记录的「当前集内播放比例」，换算成 (已看完的整集 + 本集比例)/总集数；
 * 本机没有秒进度时，退回云端集数占比 n/c。总集数缺失或为 0 则不显示。
 */
function epProgress(it: MineItem): number | undefined {
  const n = it.episode ?? 0
  const c = it.episode_cnt ?? 0
  if (c <= 0) return undefined
  if (n >= c) return 1
  if (n <= 0) return undefined

  let inEp = 1
  if (it.episode_id) {
    const pos = loadPosition(it.episode_id)
    const dur = loadDuration(it.episode_id)
    if (dur > 0 && pos > 0) inEp = Math.min(1, pos / dur)
  }
  return Math.min(1, Math.max(0, (n - 1 + inEp) / c))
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
  const routeTab = route.segments[1] ?? 'history'
  // 已下线的 tab（点赞/追剧）或非法值统一回退到历史，避免落到「还没接数据」空态
  const tab = MINE_TABS.some((t) => t.key === routeTab) ? routeTab : 'history'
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
  /** 翻页（非首屏）失败信息：只在列表底部给重试，不清空已加载内容 */
  const [moreErr, setMoreErr] = useState('')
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
  /** 各页签数量：历史/收藏/预约/点赞取同步快照，追剧与列表 total 用接口校正 */
  const [counts, setCounts] = useState<Record<string, number>>({})
  /** 追剧数不在同步快照里，每次登录进页面静默补一次即可 */
  const followCountTried = useRef(false)
  /** series_id → real / cartoon / ai / unknown（上游不给，得按 id 回查） */
  const [kindOf, setKindOf] = useState<Record<string, string>>({})

  /** 退出登录后把列表清空，回到未登录的空白态 */
  const clearList = () => {
    setItems([])
    setCursor('')
    setHasMore(false)
    setReason('')
    setMoreErr('')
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
      if (replace) setMoreErr('')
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
        setItems((prev) => {
          if (replace) return list
          const seen = new Set(prev.map((it) => it.series_id).filter(Boolean))
          return [...prev, ...list.filter((it) => !it.series_id || !seen.has(it.series_id))]
        })
        setCursor(page.cursor ?? '')
        setHasMore(Boolean(page.has_more) && Boolean(page.cursor))
        setReason(page.reason ?? '')
        setMoreErr('')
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
        // 第一页用接口 total 校正页签数量（翻页不覆盖）
        if (replace) {
          if (key === 'reserve') {
            if (typeof page.online_total === 'number' || typeof page.offline_total === 'number') {
              setCounts((c) => ({
                ...c,
                reserve: (page.online_total ?? 0) + (page.offline_total ?? 0),
              }))
            } else if (typeof page.total === 'number') {
              const total = page.total
              setCounts((c) => ({ ...c, reserve: total }))
            }
          } else if (typeof page.total === 'number') {
            const total = page.total
            setCounts((c) => ({ ...c, [key]: total }))
          }
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        if (next) setMoreErr(msg)
        else setReason(msg)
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
      setCounts({})
      followCountTried.current = false
      return
    }
    let alive = true
    // 进页面就打一次全类触发式拉取（内核按类节流），随后读到的本地状态会更接近云端
    triggerSync('all')
    void accountApi
      .syncState()
      .then((st) => {
        if (!alive) return
        setSync(st)
        const k = st.kinds ?? {}
        setCounts((prev) => ({
          ...prev,
          history: k.history?.total ?? prev.history,
          fav: k.collect?.total ?? prev.fav,
          reserve: k.reserve?.total ?? prev.reserve,
          like: k.like?.total ?? prev.like,
        }))
        // 追剧（书架）不在同步分类里，单独取一次总数
        if (!followCountTried.current) {
          followCountTried.current = true
          accountApi
            .follow('')
            .then((p) => {
              if (alive && typeof p.total === 'number') {
                const total = p.total
                setCounts((c) => ({ ...c, follow: total }))
              }
            })
            .catch(() => undefined)
        }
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
      setToast(st.failed?.length ? `已同步，但还有 ${st.failed.length} 条改动没推到云端` : '已和红果云端同步')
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
  /* 同步失败不再静默：队列里正在重试的错误、重试到上限被放弃的操作、
     以及某一栏拉取失败，都从 /api/sync/state 带回来，在这里给出可见提示。 */
  const outboxErr = (sync?.outbox ?? []).find((o) => o.last_error)?.last_error ?? ''
  const failedOps = sync?.failed ?? []
  const failedErr = [...failedOps].reverse().find((o) => o.last_error)?.last_error ?? ''
  const kindErrs = Object.entries(sync?.kinds ?? {})
    .filter(([, v]) => v.ok === false && v.error)
    .map(([k, v]) => `${k}: ${v.error}`)
  const syncErrTitle = [
    outboxErr ? `队列最近一次推送失败：${outboxErr}` : '',
    failedErr ? `已放弃的操作最后错误：${failedErr}` : '',
    ...kindErrs.map((e) => `拉取失败 ${e}`),
  ]
    .filter(Boolean)
    .join('\n')

  // 切 tab / 切预约分组 / 重新点导航 / 登录态变化都要重拉
  useEffect(() => {
    setItems([])
    setCursor('')
    setHasMore(false)
    setReason('')
    void load(tab, '', true, sub)
    // 切 tab 定向补拉对应分类的快照（冷却由内核掌管）
    const kind = TAB_SYNC_KIND[tab]
    if (kind) triggerSync(kind)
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
                      title="从红果云端拉取收藏、预约与观看历史，并重试本机还没推成功的改动"
                    >
                      {syncBusy ? '同步中…' : '同步'}
                    </button>
                    <em className={css.syncAgo}>{syncBusy ? '正在连接云端…' : syncAgo}</em>
                    {!syncBusy && sync?.logged_in && (
                      <>
                        <em
                          className={syncPending ? css.syncPend : `${css.syncPend} ${css.syncOk}`}
                          title={syncErrTitle || undefined}
                        >
                          {syncPending ? (
                            <>
                              {sync.pending ? `待推 ${sync.pending}` : ''}
                              {sync.pending && sync.pending_local ? ' · ' : ''}
                              {sync.pending_local ? `仅本机 ${sync.pending_local}` : ''}
                              {outboxErr ? ' · 推送遇错' : ''}
                            </>
                          ) : (
                            <>
                              云端已同步
                              <span className={css.syncKinds}>
                                收藏 {sync.kinds?.collect?.total ?? 0} · 预约{' '}
                                {sync.kinds?.reserve?.total ?? 0} · 历史{' '}
                                {sync.kinds?.history?.total ?? 0}
                              </span>
                            </>
                          )}
                        </em>
                        {(failedOps.length > 0 || kindErrs.length > 0) && (
                          <em className={css.syncFail} title={syncErrTitle || undefined}>
                            {failedOps.length
                              ? `${failedOps.length} 条改动没推到云端${failedErr ? ` · ${failedErr}` : ''}`
                              : `有 ${kindErrs.length} 栏数据拉取失败`}
                          </em>
                        )}
                      </>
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
                {counts[t.key] ? <i className={css.tabNum}>{counts[t.key]}</i> : null}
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
          ) : loading && items.length === 0 ? (
            <PosterGridSkeleton />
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
                    if (!it.series_id) return
                    // 历史 / 追剧卡片带上云端集号，详情页主按钮直接续播到该集
                    const withEp = tab === 'history' || tab === 'follow'
                    const ep =
                      withEp && it.episode && it.episode > 0 ? `?ep=${it.episode}` : ''
                    navigate(`/series/${it.series_id}${ep}`)
                  }}
                />
              ))}
            </div>
          )}

          <InfiniteLoader
            count={items.length}
            hasMore={hasMore}
            loading={loading}
            error={moreErr}
            onLoad={() => void load(tab, cursor, false, sub)}
            endText={null}
          />
        </div>
      </div>
    </div>
  )
}
