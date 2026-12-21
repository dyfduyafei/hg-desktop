import { useEffect, useRef, useState } from 'react'
import { dlApi, type DlTask } from '../api'
import { useDlCfg } from '../app/dlStore'
import css from './DownloadHud.module.css'

function fmtSize(n?: number) {
  const v0 = n ?? 0
  if (v0 <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = v0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`
}

/** 两声上行提示音，无需音频资源；音频不可用时静默。 */
function playDoneSound() {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    const t0 = ctx.currentTime
    ;[784, 1046.5].forEach((f, i) => {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.type = 'sine'
      o.frequency.value = f
      const t = t0 + i * 0.14
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.16, t + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26)
      o.connect(g)
      g.connect(ctx.destination)
      o.start(t)
      o.stop(t + 0.3)
    })
    window.setTimeout(() => void ctx.close().catch(() => {}), 900)
  } catch {
    /* 浏览器禁止自动播放等场景忽略 */
  }
}

/**
 * 全局下载浮层：下载中显示进度卡，任务完成弹提醒。
 * 轮询常驻（有任务 1.2s / 空闲 4s），完成判定只对「本次运行期间新进入 done」的任务生效，
 * 首次加载把已结束任务记为已知，避免打开应用就弹一堆历史完成。
 */
export function DownloadHud() {
  const floatProgress = useDlCfg((s) => s.floatProgress)
  const notifyDone = useDlCfg((s) => s.notifyDone)
  const notifySound = useDlCfg((s) => s.notifySound)

  const [running, setRunning] = useState<DlTask[]>([])
  const [queue, setQueue] = useState<DlTask[]>([])
  const [doneHover, setDoneHover] = useState(false)
  // 手动收起进度卡后，等所有任务结束再复位，下次下载照常弹出
  const [floatOff, setFloatOff] = useState(false)

  const seenRef = useRef<Set<string> | null>(null)
  const soundRef = useRef(notifySound)
  soundRef.current = notifySound

  useEffect(() => {
    let alive = true
    let timer = 0

    const tick = async () => {
      let hasRunning = false
      try {
        const r = await dlApi.tasks()
        if (!alive) return
        const items = r.items || []
        const run = items.filter((t) => t.status === 'running')
        hasRunning = run.length > 0

        setRunning((prev) => {
          const same =
            prev.length === run.length &&
            prev.every((t, i) => {
              const n = run[i]
              return (
                t.id === n.id &&
                t.done === n.done &&
                t.total === n.total &&
                t.bytes === n.bytes
              )
            })
          return same ? prev : run
        })

        const ended = items.filter((t) => t.status !== 'running')
        if (!seenRef.current) {
          seenRef.current = new Set(ended.map((t) => t.id))
        } else {
          const fresh = ended.filter(
            (t) => t.status === 'done' && !seenRef.current!.has(t.id),
          )
          if (fresh.length) {
            fresh.forEach((t) => seenRef.current!.add(t.id))
            if (soundRef.current) playDoneSound()
            setQueue((q) => [...q, ...fresh])
          }
        }
      } catch {
        /* 内核未就绪时静默，下一轮继续 */
      }
      if (alive) timer = window.setTimeout(tick, hasRunning ? 1200 : 4000)
    }

    void tick()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [])

  const head = queue[0]

  useEffect(() => {
    if (!running.length && floatOff) setFloatOff(false)
  }, [running.length, floatOff])

  // 完成卡 3.2s 自动消失；鼠标悬停时暂停计时，方便点「在访达中显示」。
  useEffect(() => {
    if (!head || doneHover) return
    const id = head.id
    const t = window.setTimeout(() => {
      setQueue((q) => (q[0]?.id === id ? q.slice(1) : q))
    }, 3200)
    return () => window.clearTimeout(t)
  }, [head, doneHover])

  // 提示音独立于卡片开关：即便关闭完成弹窗，勾选声音后仍会响。
  if (!floatProgress && !notifyDone) return null
  if (!running.length && !(notifyDone && head)) return null

  const goDownloads = () => {
    window.location.hash = '#/downloads'
  }

  return (
    <div className={css.hud}>
      {notifyDone && head && (
        <div
          className={css.done}
          onMouseEnter={() => setDoneHover(true)}
          onMouseLeave={() => setDoneHover(false)}
        >
          <div className={css.doneIcon}>
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </div>
          <div className={css.doneBody}>
            <div className={css.doneTitle}>
              {queue.length > 1 ? `${queue.length} 个下载已完成` : '下载完成'}
            </div>
            <div className={css.doneText} title={head.title}>
              {head.title}
            </div>
            <div className={css.doneMeta}>
              {head.done} 集 · {fmtSize(head.bytes)}
            </div>
          </div>
          <div className={css.doneActs}>
            <button
              className={css.act}
              onClick={() => {
                void dlApi.reveal({ id: head.id }).catch(() => {})
              }}
            >
              在访达中显示
            </button>
            <button className={css.act} onClick={() => setQueue((q) => q.slice(1))}>
              知道了
            </button>
          </div>
        </div>
      )}

      {floatProgress && running.length > 0 && !floatOff && (
        <div className={css.float}>
          <div className={css.floatHead}>
            <span className={css.dot} />
            <span className={css.label}>
              正在下载{running.length > 1 ? ` · ${running.length} 个任务` : ''}
            </span>
            <button className={css.headBtn} onClick={goDownloads}>
              下载管理
            </button>
            <button
              className={`${css.headBtn} ${css.x}`}
              aria-label="收起下载进度"
              onClick={() => setFloatOff(true)}
            >
              <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          {running.slice(0, 3).map((t) => {
            const pct = t.total ? Math.min(100, Math.round((t.done / t.total) * 100)) : 0
            return (
              <div className={css.item} key={t.id}>
                <div className={css.title} title={t.title}>
                  {t.title}
                </div>
                <div className={css.bar}>
                  <i style={{ width: `${pct}%` }} />
                </div>
                <div className={css.meta}>
                  <span>
                    {t.done}/{t.total} 集
                  </span>
                  <span>{fmtSize(t.bytes)}</span>
                  <span className={css.pct}>{pct}%</span>
                </div>
              </div>
            )
          })}
          {running.length > 3 && (
            <div className={css.more}>还有 {running.length - 3} 个任务在下载</div>
          )}
        </div>
      )}
    </div>
  )
}
