import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { coreUrl } from '../api'

/**
 * 站内表情：接口里的评论/剧评正文是 "[吃瓜]" 这种短码，官方客户端渲染成字节系小图。
 * 图源走内核 /api/emojis（缓存了短码 → 抖音表情图地址），
 * 红果的部分叫法和抖音不同名，用 ALIAS 换成抖音名。
 * 清单没拉到、或短码不在清单里时退回 Unicode（CHARS），再找不到就原样保留文本，不吞内容。
 */

// ALIAS：红果短码 → 抖音清单里的名字（带方括号）
const ALIAS: Record<string, string> = {
  爱慕: '[色]',
  心动: '[爱心]',
  爱了: '[爱心]',
  哭: '[流泪]',
  怒: '[发怒]',
  生气: '[发怒]',
  酷: '[酷拽]',
  吃瓜: '[吃瓜群众]',
  什么: '[疑问]',
  疑惑: '[疑问]',
  探究: '[暗中观察]',
  爽: '[好开心]',
  开心: '[好开心]',
  重拳出击: '[拳头]',
  求爆更: '[求求了]',
  催更: '[求求了]',
  没看够: '[星星眼]',
  赶稿中: '[奋斗]',
  笑: '[微笑]',
  哈哈: '[大笑]',
  哈哈哈: '[大笑]',
  破涕为笑: '[笑哭]',
  捂脸哭: '[笑哭]',
  哭笑: '[笑哭]',
  惊呆: '[震惊]',
  吃惊: '[震惊]',
  惊讶: '[震惊]',
  无语: '[无语流汗]',
  尴尬: '[尴尬流汗]',
  汗: '[擦汗]',
  流汗: '[擦汗]',
  悲伤: '[难过]',
  抱抱: '[抱抱你]',
  祈祷: '[黄脸祈祷]',
  干杯: '[黄脸干杯]',
  玫瑰花: '[玫瑰]',
  牛: '[强]',
  狗头: '[二哈]',
  加油: '[一起加油]',
  菜: '[菜狗]',
  吐舌头: '[吐舌]',
  嫌弃: '[鄙视]',
  你细品: '[思考]',
  饱了: '[干饭人]',
  懂了: '[机智]',
  敬礼: '[抱拳]',
  KISS: '[kisskiss]',
  哭哭: '[泣不成声]',
  泪目: '[快哭了]',
  打脸: '[打脸]',
  撒花: '[撒花]',
}

// CHARS：清单不可用时按短码名兜底到 Unicode
const CHARS: Record<string, string> = {
  微笑: '🙂',
  呲牙: '😁',
  偷笑: '😏',
  害羞: '😳',
  酷: '😎',
  色: '😍',
  白眼: '🙄',
  傲慢: '😤',
  委屈: '🥺',
  大哭: '😭',
  发怒: '😡',
  惊恐: '😱',
  抓狂: '😫',
  哈欠: '🥱',
  睡着: '😴',
  鼓掌: '👏',
  赞: '👍',
  强: '💪',
  弱: '👎',
  ok: '👌',
  握手: '🤝',
  抱拳: '🙏',
  合十: '🙏',
  爱心: '❤️',
  心碎: '💔',
  玫瑰: '🌹',
  凋谢: '🥀',
  礼物: '🎁',
  蛋糕: '🎂',
  咖啡: '☕',
  饭: '🍚',
  吃瓜: '🍉',
  西瓜: '🍉',
  啤酒: '🍺',
  狗: '🐶',
  狗头: '🐶',
  猪: '🐷',
  熊猫: '🐼',
  兔子: '🐰',
  老虎: '🐯',
  骷髅: '💀',
  便便: '💩',
  月亮: '🌙',
  太阳: '☀️',
  星星: '⭐',
  闪电: '⚡',
  炸弹: '💣',
  刀: '🔪',
  药: '💊',
  红包: '🧧',
  钱: '💰',
  灯泡: '💡',
  火: '🔥',
  水: '💧',
  雪人: '⛄',
  彩虹: '🌈',
  飞机: '✈️',
  手机: '📱',
  电脑: '💻',
  音乐: '🎵',
  电影: '🎬',
  书: '📖',
  笔: '✏️',
  捂脸: '🤦',
  笑哭: '😂',
  送心: '💗',
  没看够: '🤩',
  灵光一现: '💡',
  摸鱼: '🐟',
  比心: '🫰',
  疑问: '❓',
  打脸: '🤕',
  舔屏: '😋',
  傲娇: '😤',
  爱慕: '😍',
  大笑: '😄',
  开心: '😊',
  调皮: '😜',
  思考: '🤔',
  允悲: '😢',
  无聊: '😒',
  口罩: '😷',
  生病: '🤒',
  耶: '✌️',
  拜托: '🙏',
  拳头: '👊',
  干杯: '🍻',
  可乐: '🥤',
  鬼: '👻',
  外星人: '👽',
  猫: '🐱',
  狮子: '🦁',
  鸡: '🐔',
  花: '🌸',
  叶子: '🍃',
  抱抱: '🤗',
  亲吻: '😘',
  抠鼻: '🤏',
  泪奔: '😭',
  泪目: '🥲',
  鼻血: '🩸',
  问号: '❓',
  绝了: '👏',
  打call: '🙌',
  蜡烛: '🕯️',
  薯条: '🍟',
  快哭了: '🥹',
  奸笑: '😏',
  做鬼脸: '😜',
  撇嘴: '😕',
}

const PATTERN = /\[([^[\]]{1,10})\]/g

/** 短码原文（带方括号）→ 表情图地址 */
let URLS: Record<string, string> = {}
let version = 0
let loading = false
let loaded = false
const listeners = new Set<() => void>()

function notify() {
  version += 1
  listeners.forEach((fn) => fn())
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** 拉一次表情清单（幂等）。失败后允许下次重试。 */
export function ensureEmojis() {
  if (loaded || loading) return
  loading = true
  void coreUrl()
    .then((root) => fetch(`${root}/api/emojis`))
    .then((r) => (r.ok ? r.json() : null))
    .then((d: { items?: { name: string; url: string }[]; map?: Record<string, string> } | null) => {
      const next: Record<string, string> = { ...(d?.map || {}) }
      for (const it of d?.items || []) if (it?.name && it?.url) next[it.name] = it.url
      if (Object.keys(next).length) {
        URLS = next
        loaded = true
        notify()
      }
    })
    .catch(() => {
      /* 拉不到就用兜底字符 */
    })
    .finally(() => {
      loading = false
    })
}

/** 表情清单（短码原文 → 图片地址），需要点表情面板时用 */
export function useEmojiPictures(): Record<string, string> {
  useSyncExternalStore(subscribe, () => version, () => 0)
  useEffect(() => {
    ensureEmojis()
  }, [])
  return URLS
}

type Piece = { text: string; img?: string; ch?: string }

function resolve(inner: string): { img?: string; ch?: string } {
  const direct = URLS[`[${inner}]`]
  if (direct) return { img: direct }
  const alias = ALIAS[inner]
  if (alias && URLS[alias]) return { img: URLS[alias] }
  const ch = CHARS[inner]
  return ch ? { ch } : {}
}

function split(text: string): Piece[] {
  const out: Piece[] = []
  let last = 0
  const re = new RegExp(PATTERN.source, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const hit = resolve(m[1])
    if (!hit.img && !hit.ch) continue
    if (m.index > last) out.push({ text: text.slice(last, m.index) })
    out.push({ text: m[0], ...hit })
    last = m.index + m[0].length
  }
  if (!out.length) return [{ text }]
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}

/** 评论/剧评正文用：把 [表情名] 渲染成字节系表情图 */
export function EmojiText({ text }: { text: string }) {
  useSyncExternalStore(subscribe, () => version, () => 0)
  useEffect(() => {
    ensureEmojis()
  }, [])
  const pieces = split(text || '')
  if (pieces.length === 1 && !pieces[0].img && !pieces[0].ch) return <>{pieces[0].text}</>
  const nodes: ReactNode[] = pieces.map((p, i) =>
    p.img ? (
      <img className="emPic" src={p.img} alt={p.text} title={p.text} key={i} draggable={false} />
    ) : p.ch ? (
      <span className="em" key={i}>
        {p.ch}
      </span>
    ) : (
      <span key={i}>{p.text}</span>
    ),
  )
  return <>{nodes}</>
}

/** 纯文本预览用：把短码换成对应 Unicode，找不到就删掉（标题、单行摘要这类不能放图的地方） */
export function stripEmoji(text: string): string {
  return (text || '')
    .replace(PATTERN, (_m, inner: string) => CHARS[inner] || '')
    .replace(/\s+/g, ' ')
    .trim()
}
