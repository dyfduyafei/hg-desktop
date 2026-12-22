/**
 * 本地内核（Go sidecar）的接口层。
 * 内核地址由 Rust 端在启动时拿到 `HONGGUO_CORE_READY http://127.0.0.1:PORT` 后保存，
 * 前端通过 `core_url` 命令取。
 * 浏览器预览（含局域网访问）没有 Tauri，走同源相对路径 `/api`、`/stream`，
 * 由 vite dev server 反代到内核——这样手机/别的电脑打开也能用，内核不用对外监听。
 */
let base: string | null = null
let resolved = false
let pending: Promise<string> | null = null

const DEV_CORE = ''

type CoreDiagnostics = {
  ready: boolean
  url?: string | null
  arch: string
  exe: string
  sidecar?: string | null
  ffmpeg?: string | null
  log_path?: string | null
  log_tail: string
  last_error?: string | null
}

async function invokeCore(): Promise<string | null> {
  const internals = (window as unknown as {
    __TAURI_INTERNALS__?: { invoke: (cmd: string) => Promise<unknown> }
  }).__TAURI_INTERNALS__
  if (!internals) return null
  try {
    const url = await internals.invoke('core_url')
    return typeof url === 'string' && url ? url : null
  } catch {
    return null
  }
}

async function invokeCoreDiagnostics(): Promise<CoreDiagnostics | null> {
  const internals = (window as unknown as {
    __TAURI_INTERNALS__?: { invoke: (cmd: string) => Promise<unknown> }
  }).__TAURI_INTERNALS__
  if (!internals) return null

  let timer = 0
  const timeout = new Promise<null>((resolve) => {
    timer = window.setTimeout(() => resolve(null), 5000)
  })

  try {
    return await Promise.race([
      internals.invoke('core_diagnostics') as Promise<CoreDiagnostics>,
      timeout,
    ])
  } catch {
    return null
  } finally {
    window.clearTimeout(timer)
  }
}

function formatCoreDiagnostics(d: CoreDiagnostics): string {
  return [
    `arch=${d.arch}`,
    `ready=${d.ready}`,
    d.url ? `url=${d.url}` : '',
    d.last_error ? `error=${d.last_error}` : '',
    d.sidecar ? `sidecar=${d.sidecar}` : 'sidecar=<missing>',
    d.ffmpeg ? `ffmpeg=${d.ffmpeg}` : 'ffmpeg=<missing>',
    d.log_path ? `log=${d.log_path}` : '',
    d.log_tail ? `\n${d.log_tail.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

export async function coreDiagnosticsText(): Promise<string | null> {
  const d = await invokeCoreDiagnostics()
  return d ? formatCoreDiagnostics(d) : null
}

/** 内核起得比界面慢，这里带重试地等它（最多 ~15s） */
export function coreUrl(): Promise<string> {
  if (resolved) return Promise.resolve(base as string)
  if (!pending) {
    pending = (async () => {
      for (let i = 0; i < 60; i += 1) {
        const url = await invokeCore()
        if (url) {
          base = url
          resolved = true
          return url
        }
        if (!(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) {
          // 浏览器预览：同源，交给 vite proxy
          base = DEV_CORE
          resolved = true
          return base
        }
        await new Promise((r) => setTimeout(r, 250))
      }
      const diag = await invokeCoreDiagnostics()
      const detail = diag ? formatCoreDiagnostics(diag) : ''
      throw new Error(detail ? `内核还没就绪\n${detail}` : '内核还没就绪')
    })()
  }
  return pending
}

async function send<T>(path: string, method: 'POST' | 'DELETE', body?: unknown): Promise<T> {
  const root = await coreUrl()
  const res = await fetch(root + path, {
    method,
    cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  })
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`)
  return res.json() as Promise<T>
}

async function get<T>(path: string): Promise<T> {
  const root = await coreUrl()
  const res = await fetch(root + path, { cache: 'no-store', signal: AbortSignal.timeout(30000) })
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`)
  return res.json() as Promise<T>
}

/** 封面/头像都走内核代理（上游要求带签名 + 解密），前端只拿这个地址 */
export function img(url?: string): string {
  if (!url) return ''
  if (url.startsWith('http')) return `${base ?? ''}/api/img?u=${encodeURIComponent(url)}`
  return url
}

/** 播放地址：内核把解密好的本地 MP4 通过 /stream 吐出，原生支持 Range（可拖拽） */
export async function streamUrl(
  episodeId: string,
  quality: string,
  size?: number,
): Promise<string> {
  const root = await coreUrl()
  const qs = new URLSearchParams({ quality })
  if (size) qs.set('v', String(size))
  return `${root}/stream/${encodeURIComponent(episodeId)}?${qs.toString()}`
}

/**
 * 流式播放地址：内核边回源边解密并支持 Range，无需等待整集下载/重封装。
 * 浏览器 <video> 直接挂这个 URL；失败时调用方应回退到 prepare + streamUrl 链路。
 */
export async function vstreamUrl(episodeId: string, quality: string): Promise<string> {
  const root = await coreUrl()
  const qs = new URLSearchParams({ quality })
  return `${root}/vstream/${encodeURIComponent(episodeId)}?${qs.toString()}`
}

export type ServerBadgeStyle = {
  text?: string
  background_colors?: string[]
  dark_background_colors?: string[]
  orientation?: number
  position?: number
  icon_url?: string
  dark_icon_url?: string
}

export type ServerRecStyle = {
  background_colors?: string[]
  dark_background_colors?: string[]
  background_color?: string
  dark_background_color?: string
  background_transparency?: string
  dark_background_transparency?: string
  text_color?: string
  dark_text_color?: string
  text_transparency?: string
  dark_text_transparency?: string
  orientation?: number
}

export type ListItem = {
  id?: string
  series_id?: string
  title: string
  cover_url?: string
  description?: string
  episode_count?: number
  rank?: number
  score?: number | string
  heat?: string | number
  labels?: string[]
  /** 剧名旁的上游角标文案，如「爆剧」 */
  tag_text?: string
  /** 角标渐变色 */
  tag_colors?: string[]
  /** 角标完整样式（方向/图标/深色配色等） */
  tag_style?: ServerBadgeStyle
  categories?: string[]
  /** 多季剧的季信息，如「第1季」；来自详情 rows */
  season_text?: string
  online?: boolean
  /** 上新日历带的上架时间 */
  publish_at?: string
  /** 详情/榜单返回的创建时间（ISO 或日期） */
  created_at?: string
  /** 上新日历的档期文案（「预计12月25日上线」） */
  note?: string
  /** 上游标记当前账号是否已经预约过 */
  subscribed?: boolean
  rating?: string
  content_type?: number
  status?: number
  follow_count?: number
  play_count?: number
  /** 推荐流服务端直接下发的热度文案，如「10669万热度」 */
  heat_text?: string
  /** 榜单/推荐理由，如「热播榜 No.1」 */
  heat_reason?: string
  heat_icon?: string
  heat_colors?: string[]
  heat_style?: ServerRecStyle
  theme_color?: string
  cast?: string[]
  cast_label?: string
  rows?: { kind?: number; text?: string; schema?: string; icon_url?: string }[]
  rec_tags?: FeedRecTag[]
  celebrities?: FeedCelebrity[]
}

export type FeedRecTag = {
  text: string
  reason?: string
  icon_url?: string
  schema?: string
  data_type?: number
  rec_type?: number
  style?: ServerRecStyle
}

export type FeedCelebrity = {
  id?: string
  name?: string
  role_name?: string
  sub_title?: string
  avatar?: string
  schema?: string
  type?: number
}

/** 筛选面板的一行：key 是上游参数名，options 是可选值 */
export type FilterRow = {
  key: string
  name: string
  options: { name: string; value: string }[]
}

/** 榜单：一个 content（全部/系列剧/…）下有多个 board（推荐榜/热播榜/…） */
export type RankPeriod = { id: string; name: string; label?: string }
export type RankBoard = { id: string; name: string; history?: RankPeriod[] }
export type RankContent = { id: string; name: string; boards?: RankBoard[] }
export type RankItem = ListItem & {
  position?: number
  /** 演员榜的行：只有演员名、账号 id 和头像，没有剧集字段 */
  actor?: string
  user_id?: string
  avatar_url?: string
  right_text?: string
  actors?: string[]
  hot_comment?: string
  reserve_text?: string
  publish_note?: string
  subscribed?: boolean
  promoted?: boolean
  digg_count?: number
  /** 上架日期（YYYY-MM-DD），新剧榜/新剧胶囊用它判断 */
  created_at?: string
  /** 还没上线的预告作品：走详情页看主页，不直接播 */
  preview?: boolean
}
export type RankResult = Paged<RankItem> & {
  contents?: RankContent[]
  content?: string
  board?: string
  period?: string
}

export type Paged<T> = {
  items: T[]
  cursor?: string
  has_more?: boolean
}

/** 热搜榜条目 */
export type HotItem = {
  series_id?: string
  title: string
  cover_url?: string
  episode_count?: number
  position?: number
  search_score?: string
  heat?: string
  tag?: string
  tag_color?: string
  sub_info?: string[]
  expect?: string
}

export type HotTopic = { id?: string; title: string; query?: string; heat?: string }

export type HotBoard = { name: string; items?: HotItem[]; topics?: HotTopic[] }

export type HotSearch = { guesses?: HotItem[]; boards?: HotBoard[] }

/** 详情页：剧集主体 */
export type SeriesDetail = {
  id: string
  title: string
  description?: string
  cover_url?: string
  episode_count?: number
  right_text?: string
  status?: number
  heat?: number
  play_count?: number
  follow_count?: number
  /** 剧级点赞（部分接口不回填，详情页通常用首集 digg_count 兜底） */
  digg_count?: number
  cats?: string[]
  cast?: string[]
  cast_label?: string
  /** 剧名旁角标：爆剧 / 新剧 / 红果首发等 */
  tag_text?: string
  tag_colors?: string[]
  tag_style?: ServerBadgeStyle
  labels?: string[]
  created_at?: string
  publish_at?: string
  subtitles?: string[]
  /** 信息行（题材、演员、评分…）：演员行里有上游的 actor_ids，可换头像 */
  rows?: { kind?: number; text?: string; schema?: string }[]
}

export type Episode = {
  id: string
  series_id?: string
  number: number
  title?: string
  cover_url?: string
  digg_count?: number
  comment_count?: number
}

/** 内核媒体准备状态：下载加密分片 → 解密重封装 → 本地可播放 MP4 */
export type PlayStatus = 'idle' | 'preparing' | 'ready' | 'failed'

export type PlayState = {
  episode_id: string
  status: PlayStatus
  /** 0~1，下载/解密进度；ready 时为 1 */
  progress?: number
  quality?: string
  /** 时长（毫秒） */
  duration?: number
  width?: number
  height?: number
  /** 明文文件大小，拼 stream URL 时做缓存版本号 */
  size?: number
  error?: string
  /** ready 后才有，形如 /stream/<id>?quality=720p&v=... */
  url?: string
}

export const QUALITIES = ['360p', '480p', '540p', '720p', '1080p'] as const
export type Quality = (typeof QUALITIES)[number]

/** 整部剧的短评（scope=series），不是分集弹幕/分集评论 */
export type CommentItem = {
  id: string
  text: string
  user?: string
  avatar?: string
  likes?: number
  replies?: number
  created_at?: number
  location?: string
  /** 被回复人的昵称；本机回复使用 */
  reply_to_user?: string
  /** 本机待发/已发的图片 dataURL（官方写接口未通前仅本地保存） */
  images?: string[]
  /** 内核本地写入、官方尚未回显的评论 */
  local?: boolean
  /** 旧前端使用的本机回复标记 */
  mine?: boolean
}

/** 一条弹幕：offset_ms 是相对本集起点的毫秒偏移 */
export type DanmakuItem = {
  id: string
  text: string
  offset_ms: number
  likes?: number
  /** 本地发出、官方尚未回显 */
  local?: boolean
  /** 合并重复后累计的条数（>1 时显示 ×N） */
  count?: number
}

export type CommentPage = {
  items: CommentItem[]
  cursor?: string
  has_more?: boolean
  total?: number
  unavailable?: boolean
  reason?: string
}

export type ActorInfo = {
  id: string
  name: string
  avatar?: string
  tags?: string[]
  followers?: number
  likes?: number
  description?: string
}

/** 演员的一部作品 */
export type ActorWork = {
  series_id?: string
  title?: string
  description?: string
  cover_url?: string
  episode_count?: number
  tags?: string[]
  heat?: number
  plays?: number
}

/** 演员发过的一条剧评（带被评的那部剧） */
export type ActorReview = {
  id: string
  text?: string
  created_at?: number
  digg?: number
  replies?: number
  score?: number
  score_suffix?: string
  series_id?: string
  series_title?: string
  cover_url?: string
}

export const api = {
  /** 刷剧：首页推荐流；channel 可选「真人剧」「漫剧」等书城频道，空为推荐 */
  discover: (cursor = '', channel = '') =>
    get<Paged<ListItem>>(
      `/api/discover?cursor=${encodeURIComponent(cursor)}&channel=${encodeURIComponent(channel)}`,
    ),
  /** 排行榜：content 空取默认内容榜 */
  rank: (content = '', board = '', cursor = '', period = '') =>
    get<RankResult>(
      `/api/rank?content=${encodeURIComponent(content)}&board=${encodeURIComponent(board)}` +
        `&cursor=${encodeURIComponent(cursor)}&period=${encodeURIComponent(period)}`,
    ),
  /** 新剧：按日期推（genre 空或 all 表示不筛） */
  newest: (cursor = '', date = '', genre = '') =>
    get<Paged<ListItem> & { date?: string; dates?: string[] }>(
      `/api/new?date=${encodeURIComponent(date)}&cursor=${encodeURIComponent(cursor)}` +
        `&genre=${encodeURIComponent(genre)}`,
    ),
  /** 筛选面板的候选条件 */
  theaterFilters: () => get<{ rows: FilterRow[] }>('/api/theater/filters'),
  /** 按条件筛剧：同名多个即多选 */
  theaterFilter: (selections: Record<string, string[]>, cursor = '') => {
    const qs = new URLSearchParams()
    for (const [k, vs] of Object.entries(selections)) for (const v of vs) qs.append(`f.${k}`, v)
    qs.set('cursor', cursor)
    return get<Paged<ListItem>>(`/api/theater/filter?${qs.toString()}`)
  },
  /** 详情页主体 */
  series: (id: string) => get<SeriesDetail>(`/api/series/${encodeURIComponent(id)}`),
  /** 分集列表（上游一次给全，这里只要 items） */
  episodes: (id: string) =>
    get<{ items: Episode[]; has_more?: boolean }>(`/api/series/${encodeURIComponent(id)}/episodes`),
  /** 让内核开始准备某一集（幂等：已在准备/已完成会直接返回当前状态）；可顺带预取另一集 */
  preparePlay: (episodeId: string, quality: string, prefetchId?: string) =>
    send<PlayState>('/api/play', 'POST', {
      episode_id: episodeId,
      quality,
      ...(prefetchId ? { prefetch_id: prefetchId } : {}),
    }),
  /** 轮询准备进度 */
  playStatus: (episodeId: string, quality: string) =>
    get<PlayState>(
      `/api/play/${encodeURIComponent(episodeId)}?quality=${encodeURIComponent(quality)}`,
    ),
  /** 相关推荐 */
  related: (id: string) => get<Paged<ListItem>>(`/api/series/${encodeURIComponent(id)}/related`),
  /** 整剧剧评（分页） */
  comments: (series: string, cursor = '', count = 8) =>
    get<CommentPage>(
      `/api/comments?series=${encodeURIComponent(series)}&episode=&scope=series` +
        `&cursor=${encodeURIComponent(cursor)}&count=${count}`,
    ),
  /** 分集评论（scope=episode，group_id 传当前集 id；游标为不透明串/偏移量） */
  episodeComments: (series: string, episode: string, cursor = '', count = 20) =>
    get<CommentPage>(
      `/api/comments?series=${encodeURIComponent(series)}&episode=${encodeURIComponent(
        episode,
      )}&scope=episode&cursor=${encodeURIComponent(cursor)}&count=${count}`,
    ),
  /** 一条评论下的回复；scope 与父评论所在列表一致。 */
  commentReplies: (
    series: string,
    episode: string,
    comment: string,
    scope: 'episode' | 'series',
    cursor = '',
    count = 20,
  ) =>
    get<CommentPage>(
      `/api/comments/replies?series=${encodeURIComponent(series)}&episode=${encodeURIComponent(
        episode,
      )}&comment=${encodeURIComponent(comment)}&scope=${scope}&cursor=${encodeURIComponent(
        cursor,
      )}&count=${count}`,
    ),
  /** 一集的弹幕（内核按 30 秒窗口并发拉取后合并，按 offset 排序） */
  danmaku: (series: string, episode: string, durationSec: number) =>
    get<{ items: DanmakuItem[]; total: number }>(
      `/api/danmaku?series=${encodeURIComponent(series)}&episode=${encodeURIComponent(
        episode,
      )}&duration=${Math.max(1, Math.min(3600, Math.ceil(durationSec || 300)))}`,
    ),
  /** 发弹幕：官方写接口未通，落本地池（local_only=true 时表示仅本机可见） */
  sendDanmaku: (p: {
    series_id: string
    episode_id: string
    text: string
    offset_ms: number
    nickname?: string
  }) =>
    send<{ ok: boolean; local_only?: boolean; pushed?: boolean; error?: string; item?: DanmakuItem }>(
      '/api/sync/social',
      'POST',
      { kind: 'danmaku', ...p },
    ),
  /** 发评论：同样走本地池 */
  sendComment: (p: {
    series_id: string
    episode_id: string
    text: string
    nickname?: string
    images?: string[]
    scope?: 'episode' | 'series'
    parent_id?: string
    reply_to_user?: string
  }) =>
    send<{
      ok: boolean
      local_only?: boolean
      pushed?: boolean
      error?: string
      item?: CommentItem & { at?: number }
    }>('/api/sync/social', 'POST', { kind: 'comment', ...p }),
  /** 演员主页的作品列表（也用来核对同名演员是谁） */
  actorWorks: (userId: string, cursor = '') =>
    get<Paged<ActorWork>>(
      `/api/actor/works?user_id=${encodeURIComponent(userId)}&cursor=${encodeURIComponent(cursor)}`,
    ),
  /** 演员发过的剧评 */
  actorReviews: (userId: string) =>
    get<{ items: ActorReview[] }>(`/api/actor/reviews?user_id=${encodeURIComponent(userId)}`),
  /** 批量取演员头像/资料（要演员 id，从详情 rows 的 schema 里抠） */
  actors: (ids: string[]) =>
    get<{ items: ActorInfo[] }>(`/api/actors?ids=${encodeURIComponent(ids.join(','))}`),
  /** 关键词搜索结果 */
  search: (q: string, cursor = '') =>
    get<Paged<ListItem>>(`/api/search?q=${encodeURIComponent(q)}&cursor=${encodeURIComponent(cursor)}`),
  /** 热搜榜 / 热点话题榜 / 预约榜 + 猜你想搜，一次取回 */
  searchHot: () => get<HotSearch>('/api/search/hot'),
  /** 输入联想词 */
  suggest: (q: string) =>
    get<{ items: { text: string; keyword?: string; kind?: number }[] }>(
      `/api/suggest?q=${encodeURIComponent(q)}`,
    ),
}

export type AccountState = {
  logged_in: boolean
  uid?: string
  nickname?: string
  avatar?: string
  mobile?: string
}

export type MineProfile = {
  logged_in: boolean
  uid?: string
  red_id?: string
  nickname?: string
  avatar?: string
  signature?: string
  vip?: boolean
}

/** 我的页三类列表（历史 / 收藏 / 预约）字段是一致的 */
export type MineItem = {
  series_id?: string
  /** 部分接口用 item_id 承载剧集 id */
  item_id?: string
  title: string
  cover?: string
  sub?: string
  /** 历史/收藏：看到第几集（1 起，0 表示还没看过），以及总集数 */
  episode?: number
  episode_cnt?: number
  /** 历史：当前看到那集的播放 id，用于匹配本机秒进度 */
  episode_id?: string
  /** 历史：最近一次观看时间（unix 秒）与这一集的播放位置（毫秒） */
  watched_at?: number
  position_ms?: number
  /** 分类：real / cartoon / ai / unknown（历史只给 ai 标记，其余靠 /api/mine/kinds 回查） */
  kind?: string
  /** 预约项才有：料定档期（unix 秒）、期待数文案、是否已上线 */
  publish_at?: number
  rec_text?: string
  online?: boolean
  category?: string
  categories?: string[]
}

export type MineList = {
  items: MineItem[]
  has_more?: boolean
  cursor?: string
  total?: number
  /** 预约才有：已上线 / 待上线两组的真实总数 */
  online_total?: number
  offline_total?: number
  logged_in?: boolean
  reason?: string
}

/** 一类数据在同步快照里的状态 */
export type SyncKindStat = { total?: number; at?: number; ok?: boolean; error?: string }

/** /api/sync/state：每类条数、上次拉取时间、待推队列 */
export type SyncState = {
  logged_in?: boolean
  last_pull?: number
  last_push?: number
  pending?: number
  pending_local?: number
  kinds?: Record<string, SyncKindStat>
}

export const accountApi = {
  state: () => get<AccountState>('/api/account'),
  profile: () => get<MineProfile>('/api/mine/profile'),
  logout: () => send<AccountState>('/api/account', 'DELETE'),
  /** 收藏/取消收藏：先落本地，后台再推官方 */
  collectSet: (series: string, on: boolean, item?: Record<string, unknown>) =>
    send<{ ok?: boolean }>('/api/sync/collect', 'POST', { series, on, item }),
  qrCode: () =>
    get<{ ok: boolean; token?: string; qr?: string; expire_at?: number; description?: string }>(
      '/api/login/qrcode',
    ),
  qrCheck: (token: string) =>
    get<{
      ok: boolean
      status: string
      logged_in?: boolean
      token?: string
      qr?: string
      description?: string
    } & Partial<AccountState>>(`/api/login/qrcheck?token=${encodeURIComponent(token)}`),
  history: (cursor = '', count = 24) =>
    get<MineList>(`/api/mine/history?count=${count}&cursor=${encodeURIComponent(cursor)}`),
  /** 播放进度回传：内核先落本地待推队列，登录态再同步到官方历史 */
  syncHistory: (p: {
    series_id: string
    episode_id: string
    title?: string
    cover?: string
    sub?: string
    position_ms: number
    duration_ms: number
    episode_index?: number
  }) =>
    send<{ ok?: boolean; pushed?: boolean; error?: string }>('/api/sync/history', 'POST', p),
  collect: () => get<MineList>('/api/mine/collect'),
  /** 预约：online=true 只取已上线的，false 只取待上线的 */
  reserve: (online = false, cursor = '') =>
    get<MineList>(
      `/api/mine/reserve?online=${online ? 1 : 0}&cursor=${encodeURIComponent(cursor)}`,
    ),
  /** 取消预约：内核先撤本地快照并进同步队列，登录态再推官方；item 是预约条目 id */
  reserveCancel: (item: string, seriesId?: string) =>
    send<{ ok?: boolean; pushed?: boolean; error?: string }>(
      '/api/sync/reserve/cancel',
      'POST',
      { item, series_id: seriesId ?? '' },
    ),
  /** 同步快照（切到我的页/看同步状态用） */
  syncState: () => get<SyncState>('/api/sync/state'),
  /** 立即拉一次云端：收藏、预约、历史、点赞 */
  syncRefresh: () => send<SyncState>('/api/sync/refresh', 'POST', {}),
  /** 批量问分类（真人剧 / 漫剧 / AI剧）：上游不直接给，靠详情里的表头推断 */
  mineKinds: (ids: string[]) =>
    get<{ kinds: Record<string, string> }>(
      `/api/mine/kinds?ids=${encodeURIComponent(ids.join(','))}`,
    ),
  like: (cursor = '', count = 24) =>
    get<MineList>(`/api/mine/like?count=${count}&cursor=${encodeURIComponent(cursor)}`),
  follow: (cursor = '', count = 24) =>
    get<MineList>(`/api/mine/shelf?count=${count}&cursor=${encodeURIComponent(cursor)}`),
}

// ---- 下载（内核 /api/dl/*，串行解析 + 边下边解密 + poster/NFO） ----

export type DlItemStatus = 'pending' | 'running' | 'done' | 'failed' | 'canceled'
export type DlTaskStatus = 'running' | 'done' | 'failed' | 'canceled'

export type DlItem = {
  index: number
  number: number
  episode_id: string
  status: DlItemStatus
  /** 0~1，当前集下载/解密进度 */
  progress: number
  file?: string
  size?: number
  duration_ms?: number
  width?: number
  height?: number
  retries?: number
  error?: string
}

export type DlTask = {
  id: string
  series_id: string
  title: string
  dir: string
  quality: string
  decrypt: boolean
  cover: boolean
  info: boolean
  merge_after?: boolean
  trash_sources?: boolean
  merge_job_id?: string
  merge_error?: string
  status: DlTaskStatus
  done: number
  total: number
  bytes: number
  error?: string
  items: DlItem[]
  created_at: number
  ended_at?: number
}

export type DlStartOptions = {
  quality?: string
  decrypt: boolean
  cover: boolean
  info: boolean
  dir: string
  mergeAfter?: boolean
  trashSources?: boolean
}

export const dlApi = {
  start: (seriesId: string, indices: number[], o: DlStartOptions) =>
    send<DlTask>('/api/dl/start', 'POST', {
      series_id: seriesId,
      indices,
      quality: o.quality ?? '',
      decrypt: o.decrypt,
      cover: o.cover,
      info: o.info,
      dir: o.dir,
      merge_after: o.mergeAfter ?? false,
      trash_sources: o.trashSources ?? true,
    }),
  tasks: () => get<{ items: DlTask[] }>('/api/dl/tasks'),
  cancel: (id: string) => send<DlTask>('/api/dl/cancel', 'POST', { id }),
  remove: (id: string) =>
    send<{ ok: boolean }>(`/api/dl/task/${encodeURIComponent(id)}`, 'DELETE'),
  reveal: (payload: { id?: string; dir?: string }) =>
    send<{ ok: boolean }>('/api/dl/reveal', 'POST', payload),
  /** 弹系统「选择文件夹」面板；用户取消时 path 为空 */
  pickDir: (current = '') =>
    send<{ path: string; abs?: string }>('/api/pickdir', 'POST', { current }),
}

// ---- 本地播放/封面缓存（内核 /api/cache/*） ----

export type CacheInfo = {
  video_bytes: number
  video_files: number
  cover_bytes: number
  cover_files: number
  video_limit: number
  cover_limit: number
  dir?: string
}

export type CacheClearResult = CacheInfo & {
  freed_video: number
  freed_cover: number
}

export const cacheApi = {
  info: () => get<CacheInfo>('/api/cache/info'),
  config: (payload: { video_bytes?: number; cover_bytes?: number }) =>
    send<CacheInfo>('/api/cache/config', 'POST', payload),
  clear: (what: 'video' | 'cover' | 'all' = 'all') =>
    send<CacheClearResult>('/api/cache/clear', 'POST', { what }),
}

// ---- 下载后合并（内核 /api/merge/*，ffmpeg concat 无损拼接 + 校验 + 移废纸篓） ----

export type MergeJobStatus = 'running' | 'done' | 'failed' | 'canceled'

export type MergeJob = {
  id: string
  dir: string
  output: string
  files: string[]
  status: MergeJobStatus
  /** 0~1；无法探测总时长时结束前停在不确定进度 */
  progress: number
  error?: string
  warning?: string
  trashed?: string[]
  duration_ms?: number
  created_at: number
  ended_at?: number
}

export const mergeApi = {
  start: (p: { dir: string; files: string[]; output?: string; trash: boolean }) =>
    send<{ item: MergeJob }>('/api/merge/start', 'POST', p),
  jobs: () => get<{ items: MergeJob[] }>('/api/merge/jobs'),
  cancel: (id: string) => send<{ ok: boolean }>('/api/merge/cancel', 'POST', { id }),
}
