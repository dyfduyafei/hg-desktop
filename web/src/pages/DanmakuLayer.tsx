import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DanmakuItem } from '../api'
import { EmojiText } from '../app/emoji'
import css from './DanmakuLayer.module.css'

/** 一条弹幕从右到左飞完的时长（秒） */
const TRAVEL = 9
/** 同一轨道两条弹幕的最小间隔（秒），避免首尾相接糊成一片 */
const LANE_GAP = 2.6

type Props = {
  items: DanmakuItem[]
  /** 每帧读一次当前播放时间（秒），比 timeupdate 的 4Hz 顺得多 */
  getTime: () => number
  /** 视频原始宽高，用来把弹幕限制在真实画面内，不飞到黑边上 */
  videoW: number
  videoH: number
  opacity?: number
  /** 弹幕占据画面高度的比例（0.3~1），默认上方六成 */
  areaRatio?: number
  /** 字号倍率，默认 1 */
  fontScale?: number
}

/** 竖屏视频在宽播放器里会左右留黑边，弹幕只在画面矩形里飞 */
function fitRect(boxW: number, boxH: number, vw: number, vh: number) {
  if (!boxW || !boxH || !vw || !vh) return { w: boxW, h: boxH }
  const scale = Math.min(boxW / vw, boxH / vh)
  return { w: Math.round(vw * scale), h: Math.round(vh * scale) }
}

export function DanmakuLayer({
  items,
  getTime,
  videoW,
  videoH,
  opacity = 0.85,
  areaRatio = 0.6,
  fontScale = 1,
}: Props) {
  const boxRef = useRef<HTMLDivElement | null>(null)
  const areaRef = useRef<HTMLDivElement | null>(null)
  const nodes = useRef<(HTMLSpanElement | null)[]>([])
  const widths = useRef<number[]>([])
  const [box, setBox] = useState({ w: 0, h: 0 })

  /* 容器尺寸跟随窗口/抽屉开合变化 */
  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el) return
    const sync = () => setBox({ w: el.clientWidth, h: el.clientHeight })
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const area = useMemo(() => fitRect(box.w, box.h, videoW, videoH), [box, videoW, videoH])

  const font = Math.round(Math.max(13, Math.min(28, (area.w / 26) * fontScale)))
  const laneH = Math.round(font * 1.62)

  /* 分轨：按时间顺序贪心找“已经空出来”的轨道，避免同一轨道撞车 */
  const { lanes, laneCount } = useMemo(() => {
    const count = Math.max(3, Math.min(16, Math.floor((area.h * areaRatio) / laneH) || 3))
    const free = new Array<number>(count).fill(-1)
    const map = new Map<string, number>()
    const sorted = [...items].sort((a, b) => a.offset_ms - b.offset_ms)
    for (const it of sorted) {
      const t = it.offset_ms / 1000
      let lane = free.findIndex((f) => f <= t)
      if (lane < 0) {
        // 全占满：用最早空出来的那条（会轻微重叠，总比丢弹幕好）
        lane = free.indexOf(Math.min(...free))
      }
      free[lane] = t + LANE_GAP
      map.set(it.id, lane)
    }
    return { lanes: map, laneCount: count }
  }, [items, area.h, laneH, areaRatio])

  const resetWidths = useCallback(() => {
    widths.current = []
  }, [])

  useLayoutEffect(() => {
    resetWidths()
    /* 表情图是后到的（拉清单需要一次请求），1.2s 后清一次测量缓存，避免按 [笑哭] 文本宽度算 */
    const t = window.setTimeout(resetWidths, 1200)
    return () => window.clearTimeout(t)
  }, [items, font, resetWidths])

  /* 主循环：只在时间处于 [offset, offset+TRAVEL] 的弹幕可见，位置随时间线性推 */
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const t = getTime()
      const w = areaRef.current?.clientWidth ?? 0
      const list = items
      for (let i = 0; i < list.length; i += 1) {
        const node = nodes.current[i]
        if (!node) continue
        const start = list[i].offset_ms / 1000
        const elapsed = t - start
        if (w <= 0 || elapsed < 0 || elapsed > TRAVEL) {
          if (node.style.visibility !== 'hidden') node.style.visibility = 'hidden'
          continue
        }
        if (widths.current[i] === undefined) widths.current[i] = node.offsetWidth || 200
        const tw = widths.current[i]
        const x = w - (elapsed / TRAVEL) * (w + tw)
        node.style.visibility = 'visible'
        node.style.transform = `translate3d(${Math.round(x)}px, ${
          (lanes.get(list[i].id) ?? 0) * laneH
        }px, 0)`
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [items, getTime, lanes, laneH])

  return (
    <div className={css.layer} ref={boxRef} aria-hidden>
      <div
        className={css.area}
        ref={areaRef}
        style={{
          width: area.w || '100%',
          height: area.h || '100%',
          maxHeight: `${Math.max(laneCount, 1) * laneH}px`,
        }}
      >
        {items.map((it, i) => (
          <span
            key={it.id}
            ref={(el) => {
              nodes.current[i] = el
            }}
            className={`${css.item} ${it.local ? css.local : ''}`}
            style={{ fontSize: `${font}px`, opacity, lineHeight: `${laneH}px` }}
          >
            <EmojiText text={it.text} />
          </span>
        ))}
      </div>
    </div>
  )
}
