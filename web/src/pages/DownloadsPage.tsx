import { useCallback, useEffect, useRef, useState } from 'react'
import {
  dlApi,
  mergeApi,
  type DlItem,
  type DlItemStatus,
  type DlTask,
  type DlTaskStatus,
  type MergeJob,
  type MergeJobStatus,
} from '../api'
import { useDlCfg } from '../app/dlStore'
import { navigate } from '../app/router'
import pc from './pages.module.css'
import css from './DownloadsPage.module.css'

const BADGE_CLS: Record<DlTaskStatus, string> = {
  running: css.badgeRunning,
  done: css.badgeDone,
  failed: css.badgeFailed,
  canceled: css.badgeCanceled,
}

const MERGE_BADGE_CLS: Record<MergeJobStatus, string> = {
  running: css.badgeRunning,
  done: css.badgeDone,
  failed: css.badgeFailed,
  canceled: css.badgeCanceled,
}

const ITEM_CLS: Record<DlItemStatus, string> = {
  pending: css.it_pending,
  running: css.it_running,
  done: css.it_done,
  failed: css.it_failed,
  canceled: css.it_canceled,
}

function fmtSize(n?: number): string {
  if (!n || n <= 0) return ''
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`
  if (n >= 1e3) return `${Math.round(n / 1e3)} KB`
  return `${n} B`
}

function fmtDur(ms?: number): string {
  if (!ms || ms <= 0) return ''
  const s = Math.round(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(ss)}` : `${m}:${pad(ss)}`
}

function statusText(t: DlTask): string {
  if (t.status === 'running') return `下载中 ${t.done}/${t.total}`
  if (t.status === 'done') return `已完成 ${t.done} 集`
  if (t.status === 'canceled') return `已取消 ${t.done}/${t.total}`
  return `失败 ${t.done}/${t.total}`
}

/** 正在跑的那一集：卡片副标题直接给集号和百分比，不用展开详情也能看到 */
function runningHint(t: DlTask): string {
  if (t.status !== 'running') return ''
  const cur = t.items.find((it) => it.status === 'running')
  if (!cur) return t.total ? `排队中 · ${t.done}/${t.total}` : '准备中…'
  const pct = Math.round((cur.progress || 0) * 100)
  const retry = cur.retries ? ` · 第 ${cur.retries} 次重试` : ''
  return `第 ${cur.number} 集 · ${pct}%${retry}`
}

function itemStatus(t: DlItem): string {
  switch (t.status) {
    case 'done':
      return `${fmtSize(t.size) || '已完成'}${t.width ? ` · ${t.width}×${t.height}` : ''}`
    case 'running':
      return `${Math.round((t.progress || 0) * 100)}%${t.retries ? `（第 ${t.retries} 次重试）` : ''}`
    case 'pending':
      return '等待中'
    case 'canceled':
      return '已取消'
    default:
      return t.error || '下载失败'
  }
}

function mergeStatusText(j: MergeJob): string {
  const n = j.files?.length || 0
  if (j.status === 'running') {
    return j.progress > 0.03 ? `合并中 ${Math.round(j.progress * 100)}%` : '合并中…'
  }
  if (j.status === 'done') {
    const dur = fmtDur(j.duration_ms)
    return `已合并 ${n} 集${dur ? ` · ${dur}` : ''}`
  }
  if (j.status === 'canceled') return '已取消'
  return '合并失败'
}

function CheckMark({ on }: { on: boolean }) {
  return (
    <span className={`${css.check} ${on ? css.checkOn : ''}`} aria-hidden>
      {on && (
        <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
          <path
            d="m2 6.2 2.6 2.6L10 3.4"
            stroke="#fff"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </span>
  )
}

export function DownloadsPage() {
  const dir = useDlCfg((s) => s.dir)
  const trashSources = useDlCfg((s) => s.trashSources)
  const [tasks, setTasks] = useState<DlTask[]>([])
  const [mergeJobs, setMergeJobs] = useState<MergeJob[]>([])
  const [err, setErr] = useState('')
  const [actionErr, setActionErr] = useState('')
  const [openItems, setOpenItems] = useState<Record<string, boolean>>({})
  /** 每个下载任务勾选待合并的分集文件名（内核存的是相对文件名） */
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [mergingId, setMergingId] = useState<string | null>(null)
  const timer = useRef<number | null>(null)
  const alive = useRef(true)

  const load = useCallback(async () => {
    try {
      const r = await dlApi.tasks()
      if (!alive.current) return [] as DlTask[]
      setTasks(r.items || [])
      setErr('')
      return r.items || []
    } catch (e) {
      if (alive.current) setErr((e as Error).message)
      return null
    }
  }, [])

  const loadMerges = useCallback(async () => {
    try {
      const r = await mergeApi.jobs()
      if (!alive.current) return [] as MergeJob[]
      // 后端按创建时间正序，最新的展示在最上面
      setMergeJobs([...(r.items || [])].reverse())
      return r.items || []
    } catch {
      return null
    }
  }, [])

  useEffect(() => {
    alive.current = true
    let stopped = false
    const tick = async () => {
      const [list, merges] = await Promise.all([load(), loadMerges()])
      if (stopped) return
      const dlBusy = (list || []).some((t) => t.status === 'running')
      const mgBusy = (merges || []).some((j) => j.status === 'running')
      timer.current = window.setTimeout(tick, dlBusy || mgBusy ? 1500 : 5000)
    }
    void tick()
    return () => {
      stopped = true
      alive.current = false
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [load, loadMerges])

  const reveal = (t: DlTask) => {
    void dlApi.reveal({ id: t.id }).catch(() => {})
  }

  const revealRoot = () => {
    void dlApi.reveal({ dir }).catch(() => {})
  }

  const revealDir = (d: string) => {
    void dlApi.reveal({ dir: d }).catch(() => {})
  }

  const cancel = async (id: string) => {
    await dlApi.cancel(id).catch(() => {})
    void load()
  }

  const remove = async (id: string) => {
    await dlApi.remove(id).catch(() => {})
    setOpenItems((p) => {
      const n = { ...p }
      delete n[id]
      return n
    })
    setPicked((p) => {
      const n = { ...p }
      delete n[id]
      return n
    })
    void load()
  }

  const togglePick = (taskId: string, file: string) => {
    setPicked((p) => {
      const cur = p[taskId] || []
      return {
        ...p,
        [taskId]: cur.includes(file) ? cur.filter((f) => f !== file) : [...cur, file],
      }
    })
  }

  const togglePickAll = (t: DlTask, selectable: string[]) => {
    setPicked((p) => {
      const cur = p[t.id] || []
      const allOn = selectable.length > 0 && selectable.every((f) => cur.includes(f))
      return { ...p, [t.id]: allOn ? [] : selectable }
    })
  }

  const mergeSelected = async (t: DlTask) => {
    const files = (picked[t.id] || []).filter(Boolean)
    if (files.length === 0 || mergingId) return
    setMergingId(t.id)
    setActionErr('')
    try {
      const r = await mergeApi.start({
        dir: t.dir,
        files,
        output: `${t.title}.mp4`,
        trash: trashSources,
      })
      if (alive.current) setMergeJobs((j) => [r.item, ...j])
      setPicked((p) => ({ ...p, [t.id]: [] }))
      void loadMerges()
    } catch (e) {
      setActionErr((e as Error).message || '合并任务创建失败')
    } finally {
      if (alive.current) setMergingId(null)
    }
  }

  const cancelMerge = async (id: string) => {
    await mergeApi.cancel(id).catch(() => {})
    void loadMerges()
  }

  return (
    <div className={pc.page}>
      <div className="scroll-area" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <div className={css.wrap}>
          <div className={css.headRow}>
            <div>
              <h1 className={pc.title}>下载</h1>
              <p className={pc.desc}>
                {dir} · 分集命名「剧名 S01E01.mp4」，海报与 NFO 自动生成，可勾选合并为「剧名.mp4」
              </p>
            </div>
            <button className={css.rootBtn} onClick={revealRoot}>
              打开下载目录
            </button>
          </div>

          {err && <div className={css.errBox}>内核未响应：{err}</div>}
          {actionErr && <div className={css.errBox}>{actionErr}</div>}

          {mergeJobs.length > 0 && (
            <div className={css.mergePanel}>
              <div className={css.mergeHead}>
                <span className={css.mergeTitle}>合并任务</span>
                <span className={css.mergeHint}>
                  无损拼接；校验通过后按设置把原分集移入废纸篓
                </span>
              </div>
              <div className={css.mergeList}>
                {mergeJobs.map((j) => {
                  const indeterminate = j.status === 'running' && j.progress <= 0.03
                  return (
                    <div className={css.mergeRow} key={j.id}>
                      <div className={css.mergeTop}>
                        <span className={css.mergeName} title={j.output}>
                          {j.output}
                        </span>
                        <span className={`${css.badge} ${MERGE_BADGE_CLS[j.status]}`}>
                          {mergeStatusText(j)}
                        </span>
                      </div>

                      {j.status === 'running' && (
                        <div className={`${css.bar} ${indeterminate ? css.barIndet : ''}`}>
                          <i style={{ width: indeterminate ? '40%' : `${Math.round(j.progress * 100)}%` }} />
                        </div>
                      )}

                      <div className={css.mergeMeta}>
                        <span>{j.dir}</span>
                      </div>

                      {j.status === 'done' && (j.trashed?.length || 0) > 0 && (
                        <div className={css.mergeOk}>
                          已把 {j.trashed?.length ?? 0} 个原分集移入废纸篓（可在废纸篓恢复）
                        </div>
                      )}
                      {j.status === 'done' && j.warning && (
                        <div className={css.mergeWarn}>{j.warning}</div>
                      )}
                      {j.status === 'failed' && j.error && (
                        <div className={css.taskErr}>{j.error}</div>
                      )}

                      <div className={css.acts}>
                        <button className={css.act} onClick={() => revealDir(j.dir)}>
                          打开文件夹
                        </button>
                        {j.status === 'running' && (
                          <button
                            className={`${css.act} ${css.actWarn}`}
                            onClick={() => void cancelMerge(j.id)}
                          >
                            取消合并
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {!err && tasks.length === 0 && (
            <div className={css.empty}>
              <div className={css.emptyIcon}>
                <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 3v12" />
                  <path d="m7 11 5 5 5-5" />
                  <path d="M4 19h16" />
                </svg>
              </div>
              <div className={css.emptyTitle}>还没有下载任务</div>
              <div className={css.emptySub}>在剧集详情点「下载」选集，进行中和已完成的任务都会出现在这里</div>
              <button className={css.emptyBtn} onClick={() => navigate('/discover')}>
                去刷剧
              </button>
            </div>
          )}

          <div className={css.list}>
            {tasks.map((t) => {
              const pct = t.total ? Math.round((t.done / t.total) * 100) : 0
              const running = t.status === 'running'
              const expanded = Boolean(openItems[t.id])
              const hint = runningHint(t)
              const curPicked = picked[t.id] || []
              // 只有解密成明文 mp4 的已完成分集才能参与合并
              const selectable = t.decrypt
                ? t.items
                    .filter((it) => it.status === 'done' && !!it.file && it.file.endsWith('.mp4'))
                    .map((it) => it.file as string)
                : []
              const allOn =
                selectable.length > 0 && selectable.every((f) => curPicked.includes(f))
              return (
                <div className={css.card} key={t.id}>
                  <div className={css.cardHead}>
                    <div className={css.title} title={t.title}>
                      {t.title}
                    </div>
                    <span className={`${css.badge} ${BADGE_CLS[t.status]}`}>{statusText(t)}</span>
                  </div>

                  <div className={css.bar}>
                    <i
                      className={t.status === 'failed' ? css.barFail : t.status === 'canceled' ? css.barCancel : ''}
                      style={{ width: `${t.status === 'done' ? 100 : pct}%` }}
                    />
                  </div>

                  <div className={css.meta}>
                    {hint ? <span className={css.metaLive}>{hint}</span> : null}
                    {t.bytes > 0 && <span>{fmtSize(t.bytes)}</span>}
                    {t.quality ? <span>{t.quality.toUpperCase()}</span> : null}
                    <span>{t.decrypt ? '已解密 MP4' : '保留加密'}</span>
                    {t.cover && <span>poster.jpg</span>}
                    {t.info && <span>tvshow.nfo</span>}
                  </div>

                  {t.error && t.status === 'failed' && <div className={css.taskErr}>{t.error}</div>}
                  {t.merge_error && <div className={css.taskErr}>自动合并失败：{t.merge_error}</div>}

                  <div className={css.dir} title={t.dir}>
                    {t.dir}
                  </div>

                  <div className={css.acts}>
                    <button
                      className={css.act}
                      onClick={() => setOpenItems((p) => ({ ...p, [t.id]: !p[t.id] }))}
                    >
                      {expanded ? '收起详情' : `分集详情（${t.items.length}）`}
                    </button>
                    <button className={css.act} onClick={() => reveal(t)}>
                      打开文件夹
                    </button>
                    {running ? (
                      <button className={`${css.act} ${css.actWarn}`} onClick={() => void cancel(t.id)}>
                        取消下载
                      </button>
                    ) : (
                      <button className={css.act} onClick={() => void remove(t.id)}>
                        移除记录
                      </button>
                    )}
                  </div>

                  {expanded && (
                    <div className={css.items}>
                      {selectable.length > 0 && (
                        <div className={css.pickBar}>
                          <button
                            type="button"
                            className={css.pickAll}
                            onClick={() => togglePickAll(t, selectable)}
                          >
                            {allOn ? '取消全选' : '全选已下载'}
                          </button>
                          <span className={css.pickCount}>
                            {curPicked.length > 0 ? `已选 ${curPicked.length} 集` : '勾选要合并的分集'}
                          </span>
                          <span className={css.pickSpacer} />
                          <button
                            type="button"
                            className={`${css.act} ${css.actPrimary}`}
                            disabled={curPicked.length === 0 || mergingId === t.id}
                            onClick={() => void mergeSelected(t)}
                          >
                            {mergingId === t.id
                              ? '提交中…'
                              : `合并所选${curPicked.length > 0 ? `（${curPicked.length}）` : ''}`}
                          </button>
                        </div>
                      )}
                      {!t.decrypt && (
                        <div className={css.encHint}>
                          当前任务保留的是加密文件，无法直接合并；在设置里开启「解密为 MP4」后重新下载即可。
                        </div>
                      )}
                      {t.items.map((it) => {
                        const canPick =
                          it.status === 'done' &&
                          t.decrypt &&
                          !!it.file &&
                          it.file.endsWith('.mp4')
                        const checked = canPick && curPicked.includes(it.file as string)
                        return (
                          <div
                            key={it.episode_id || it.index}
                            className={`${css.itemRow} ${ITEM_CLS[it.status]} ${
                              canPick ? css.rowPick : ''
                            }`}
                            onClick={
                              canPick ? () => togglePick(t.id, it.file as string) : undefined
                            }
                          >
                            <span className={css.epLeft}>
                              {canPick ? (
                                <CheckMark on={Boolean(checked)} />
                              ) : (
                                <span className={css.checkPlaceholder} />
                              )}
                              <span className={css.epName}>第 {it.number} 集</span>
                            </span>
                            <span className={css.epState}>{itemStatus(it)}</span>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
