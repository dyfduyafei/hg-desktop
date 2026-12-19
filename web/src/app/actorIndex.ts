/**
 * 演员头像：详情页只给名字（很多剧给的是角色名），头像得自己找。
 *
 * 上游搜索会把「演员本人」也当成一条结果，形如 { id, title }，没有封面、没有集数；
 * 同一个名字可能搜出好几个人，所以不能盲取第一条——拿候选人的作品列表对一下，
 * 谁演过这部剧就是谁，再用那个 id 去 /api/actors 换真头像。
 * （旧工程走演员榜 ranklist_celebrity 兜底，但那个榜只出 15 条、翻页还 502，走不通。）
 */
import { api } from '../api'

/** `${seriesId}|${名字}` → 演员账号 id */
const ID_CACHE = new Map<string, string>()
/** 演员账号 id → 头像 */
const AVA_CACHE = new Map<string, string>()

/** 上游对没有头像的演员给同一张 /novel-static/ 占位图，用了反而像 bug */
const clean = (av?: string) => (av && !av.includes('/novel-static/') ? av : undefined)

const norm = (s?: string) => (s ?? '').replace(/\s+/g, '')

/** 这个演员的作品里有没有这部剧（id 对得上，或标题对得上） */
async function actedIn(userId: string, seriesId: string, seriesTitle: string): Promise<boolean> {
  const want = norm(seriesTitle)
  let cursor = ''
  for (let page = 0; page < 2; page += 1) {
    const res = await api.actorWorks(userId, cursor)
    for (const w of res.items ?? []) {
      if ((seriesId && w.series_id === seriesId) || (want && norm(w.title) === want)) return true
    }
    cursor = res.cursor ?? ''
    if (!cursor || !res.has_more) break
  }
  return false
}

/** 名字 → 演员账号 id（同名时用作品列表定人） */
async function pickActor(name: string, seriesId: string, seriesTitle: string): Promise<string> {
  const key = `${seriesId}|${name}`
  const cached = ID_CACHE.get(key)
  if (cached) return cached
  let id = ''
  try {
    const res = await api.search(name)
    const all = res.items ?? []
    const cands = all
      .filter((it) => !it.cover_url && !it.episode_count && norm(it.title) === norm(name))
      .slice(0, 3)
    // 只有一个人就直接用；同名多人时逐个作品列表核对
    id = cands[0]?.id ?? ''
    if (cands.length > 1) {
      for (const c of cands) {
        const uid = c.id
        if (uid && (await actedIn(uid, seriesId, seriesTitle))) {
          id = uid
          break
        }
      }
    }
  } catch {
    id = ''
  }
  if (id) ID_CACHE.set(key, id)
  return id
}

/** 找到的演员：账号 id 一定有，头像可能没有（上游给占位图时就被过滤掉了） */
export type ActorHit = { uid: string; avatar?: string }

/** 批量按名字找人；对不上的名字不出现在结果里，交给首字头像兜底 */
export async function actorsByCastName(
  names: string[],
  seriesId: string,
  seriesTitle: string,
): Promise<Map<string, ActorHit>> {
  const out = new Map<string, ActorHit>()
  const uids = await Promise.all(names.map((n) => pickActor(n, seriesId, seriesTitle)))
  const need = uids.map((uid, i) => ({ name: names[i], uid })).filter((x) => x.uid)
  // 头像有缓存就先给上，没有也先把 id 交出去（id 能点进演员主页）
  for (const x of need) out.set(x.name, { uid: x.uid, avatar: AVA_CACHE.get(x.uid) })
  const rest = need.filter((x) => !AVA_CACHE.has(x.uid))
  if (!rest.length) return out
  try {
    const res = await api.actors(rest.map((x) => x.uid))
    const byId = new Map((res.items ?? []).map((a) => [a.id, a]))
    for (const { name, uid } of rest) {
      const av = clean(byId.get(uid)?.avatar)
      if (av) {
        out.set(name, { uid, avatar: av })
        AVA_CACHE.set(uid, av)
      }
    }
  } catch {
    /* 拿不到就只显示首字 */
  }
  return out
}
