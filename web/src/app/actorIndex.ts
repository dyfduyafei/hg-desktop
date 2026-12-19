/**
 * 演员头像：详情页只给名字，头像要自己去找。
 * 上游的搜索会把「演员本人」当成一条结果排在最前，形如 { id, title }，
 * 没有封面也没有集数——拿这个 id 去 /api/actors 就能换到真头像。
 * 名字 → id、名字 → 头像都做会话级缓存，同一部接一部刷不会重复打上游。
 * （旧工程走演员榜 ranklist_celebrity 兜底，但那个榜只出 15 条、翻页还 502，这里换成搜索。）
 */
import { api } from '../api'

const NAME2ID = new Map<string, string | null>()
const NAME2AVA = new Map<string, string>()

/** 上游对没有头像的演员给同一张 /novel-static/ 占位图，用了反而像 bug */
const clean = (av?: string) => (av && !av.includes('/novel-static/') ? av : undefined)

async function actorIdByName(name: string): Promise<string> {
  const hit = NAME2ID.get(name)
  if (hit !== undefined) return hit ?? ''
  let id = ''
  try {
    const res = await api.search(name)
    const one = (res.items ?? []).find(
      (it) => !it.cover_url && !it.episode_count && (it.title ?? '').trim() === name,
    )
    id = one?.id ?? ''
  } catch {
    id = ''
  }
  NAME2ID.set(name, id || null)
  return id
}

/** 批量按名字取头像；对不上的名字直接不出现在结果里，交给首字头像兜底 */
export async function avatarsByActorName(names: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const todo: string[] = []
  for (const n of names) {
    const cached = NAME2AVA.get(n)
    if (cached) out.set(n, cached)
    else todo.push(n)
  }
  if (!todo.length) return out
  const pairs = await Promise.all(todo.map(async (n) => [n, await actorIdByName(n)] as const))
  const ids = pairs.map(([, id]) => id).filter(Boolean)
  if (ids.length) {
    try {
      const res = await api.actors(ids)
      const byId = new Map((res.items ?? []).map((a) => [a.id, a]))
      for (const [n, id] of pairs) {
        const av = clean(byId.get(id)?.avatar)
        if (av) {
          out.set(n, av)
          NAME2AVA.set(n, av)
        }
      }
    } catch {
      /* 拿不到就只显示首字 */
    }
  }
  return out
}
