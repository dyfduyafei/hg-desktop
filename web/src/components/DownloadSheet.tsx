import { useEffect, useMemo, useState } from 'react'
import { dlApi, type Episode } from '../api'
import { useDlCfg } from '../app/dlStore'
import { navigate } from '../app/router'
import css from './DownloadSheet.module.css'

const GROUP = 50

type Props = {
  open: boolean
  onClose: () => void
  seriesId: string
  title: string
  episodes: Episode[]
  /** 默认勾选的集下标（0-based）；传负数或不传表示不预选 */
  initialIndex?: number
}

/**
 * 选集下载弹层：信息架构沿用旧工程 DownloadPanel（50 集一组、全选本组/全剧/清空）。
 * 清晰度、解密、海报、NFO、目录统一在「设置 · 下载」配置，这里只负责选集与提交。
 */
export function DownloadSheet({ open, onClose, seriesId, title, episodes, initialIndex = -1 }: Props) {
  const cfg = useDlCfg()
  const [pick, setPick] = useState<number[]>([])
  const [group, setGroup] = useState(0)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const groups = useMemo(() => {
    const gs: { label: string; start: number; items: Episode[] }[] = []
    for (let i = 0; i < episodes.length; i += GROUP) {
      gs.push({
        label: `${i + 1}-${Math.min(i + GROUP, episodes.length)}`,
        start: i,
        items: episodes.slice(i, i + GROUP),
      })
    }
    return gs
  }, [episodes])

  // 每次打开：落到预选集所在分组并勾选它；没有预选则清空
  useEffect(() => {
    if (!open) return
    const idx = initialIndex >= 0 && initialIndex < episodes.length ? initialIndex : -1
    setPick(idx >= 0 ? [idx] : [])
    setGroup(idx >= 0 ? Math.floor(idx / GROUP) : 0)
    setMsg('')
    setBusy(false)
  }, [open, initialIndex, episodes.length])

  // Esc 关闭
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, busy, onClose])

  if (!open) return null

  const current = groups[group]

  const toggle = (i: number) => {
    setPick((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i].sort((a, b) => a - b)))
  }

  const pickGroupAll = () => {
    if (!current) return
    const add = current.items.map((_, j) => current.start + j)
    setPick((prev) => Array.from(new Set([...prev, ...add])).sort((a, b) => a - b))
  }

  const start = async () => {
    if (!pick.length || busy || !seriesId) return
    setBusy(true)
    setMsg('')
    try {
      await dlApi.start(seriesId, pick, {
        quality: cfg.quality,
        decrypt: cfg.decrypt,
        cover: cfg.cover,
        info: cfg.info,
        dir: cfg.dir,
        mergeAfter: cfg.mergeAfter,
        trashSources: cfg.trashSources,
      })
      onClose()
      // 直接进下载中心，新任务会立刻出现在列表里
      navigate('/downloads')
    } catch (e) {
      setMsg(`提交失败：${(e as Error).message}`)
      setBusy(false)
    }
  }

  return (
    <div className={css.mask} onMouseDown={() => !busy && onClose()}>
      <div className={css.sheet} onMouseDown={(e) => e.stopPropagation()}>
        <div className={css.head}>
          <div className={css.headMain}>
            <div className={css.title}>下载 · {title || '未命名短剧'}</div>
            <div className={css.sub}>
              已选 {pick.length} 集 · 保存到 {cfg.dir}
            </div>
          </div>
          <button className={css.x} onClick={onClose} disabled={busy} aria-label="关闭">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        <div className={css.cfgHint}>解密、海报、NFO、保存目录等在「设置 · 下载」里统一配置</div>

        {groups.length > 1 && (
          <div className={css.groupTabs}>
            {groups.map((g, gi) => (
              <button
                key={g.label}
                className={gi === group ? `${css.groupTab} ${css.groupTabOn}` : css.groupTab}
                onClick={() => setGroup(gi)}
              >
                {g.label}
              </button>
            ))}
          </div>
        )}

        <div className={css.pickBar}>
          <button className={css.pickBtn} onClick={pickGroupAll} disabled={!current}>
            全选本组
          </button>
          <button className={css.pickBtn} onClick={() => setPick(episodes.map((_, i) => i))}>
            全剧
          </button>
          <button className={css.pickBtn} onClick={() => setPick([])}>
            清空
          </button>
          <span className={css.pickInfo}>
            已选 {pick.length} / {episodes.length}
          </span>
        </div>

        <div className={css.gridScroll}>
          <div className={css.grid}>
            {(current?.items ?? episodes).map((ep, j) => {
              const idx = (current?.start ?? 0) + j
              const on = pick.includes(idx)
              return (
                <button
                  key={ep.id || idx}
                  className={on ? `${css.cell} ${css.cellOn}` : css.cell}
                  onClick={() => toggle(idx)}
                >
                  {ep.number}
                </button>
              )
            })}
          </div>
        </div>

        <div className={css.foot}>
          <span className={css.msg}>{msg}</span>
          <button className={css.cancel} onClick={onClose} disabled={busy}>
            取消
          </button>
          <button className={css.go} onClick={() => void start()} disabled={!pick.length || busy}>
            {busy ? '提交中…' : `开始下载（${pick.length}）`}
          </button>
        </div>
      </div>
    </div>
  )
}
