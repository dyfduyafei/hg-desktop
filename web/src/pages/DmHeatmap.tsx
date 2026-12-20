import { useId, useMemo } from 'react'
import type { DanmakuItem } from '../api'
import css from './PlayPage.module.css'

/* 高能进度条：按弹幕在时间轴上的密度做高斯平滑，画成面积曲线。
   已播放部分用主题色裁切高亮，其余淡白；纯展示，不拦截指针。 */

const W = 100
const H = 26
const BUCKETS = 120
/* 高斯核宽度（秒）：越大曲线越平缓，单条弹幕不会扎成尖针 */
const SIGMA_SEC = 2
/* 峰值最多占的高度：避免密度最高段顶成一整块 */
const PEAK_H = 18

export function DmHeatmap({
  items,
  duration,
  ratio,
}: {
  items: DanmakuItem[]
  duration: number
  ratio: number
}) {
  const clipId = useId().replace(/[:]/g, '')

  const area = useMemo(() => {
    if (!duration || duration <= 0 || items.length === 0) return null

    const sigma = (SIGMA_SEC / duration) * BUCKETS
    const vals = new Float64Array(BUCKETS)

    for (const it of items) {
      const t = it.offset_ms / 1000
      if (t < 0 || t > duration) continue
      const c = (t / duration) * BUCKETS
      /* 只累加 ±3σ 范围，弹幕多时也不做满 N² */
      const half = Math.ceil(sigma * 3)
      const lo = Math.max(0, Math.floor(c) - half)
      const hi = Math.min(BUCKETS - 1, Math.ceil(c) + half)
      for (let i = lo; i <= hi; i++) {
        const x = (i - c) / sigma
        vals[i] += Math.exp(-0.5 * x * x)
      }
    }

    let max = 0
    for (let i = 0; i < BUCKETS; i++) if (vals[i] > max) max = vals[i]
    if (max <= 0) return null

    /* 0.75 次幂压缩峰值差，让稀疏段也能看出起伏；振幅封顶 PEAK_H */
    let areaD = `M0,${H}`
    let lineD = ''
    for (let i = 0; i < BUCKETS; i++) {
      const v = Math.pow(vals[i] / max, 0.75)
      const x = (i / (BUCKETS - 1)) * W
      const y = H - 1.5 - v * PEAK_H
      const p = `${x.toFixed(2)},${y.toFixed(2)}`
      areaD += ` L${p}`
      lineD += `${i === 0 ? 'M' : 'L'}${p} `
    }
    areaD += ` L${W},${H} Z`
    return { areaD, lineD }
  }, [items, duration])

  if (!area) return null

  const playedW = Math.max(0, Math.min(1, ratio)) * W

  return (
    <div className={css.heat} aria-hidden>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <path d={area.areaD} className={css.heatBase} />
        <path d={area.lineD} className={css.heatLineBase} />
        <clipPath id={clipId}>
          <rect x="0" y="0" width={playedW} height={H} />
        </clipPath>
        <g clipPath={`url(#${clipId})`}>
          <path d={area.areaD} className={css.heatOn} />
          <path d={area.lineD} className={css.heatLineOn} />
        </g>
      </svg>
    </div>
  )
}
