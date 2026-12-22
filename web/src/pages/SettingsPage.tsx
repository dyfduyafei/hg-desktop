import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRefreshNonce } from '../app/navStore'
import { useTheme } from '../app/themeStore'
import { DEFAULT_NAV_ORDER, MAIN_NAV } from '../app/nav'
import { useNavConfig } from '../app/navConfig'
import {
  DEFAULT_TOPBAR_ACTION_ORDER,
  DEFAULT_TOPBAR_HIDDEN,
  TOPBAR_ACTION_LABELS,
  useTopBarConfig,
  type TopBarActionKey,
} from '../app/topBarConfig'
import { DEFAULT_FEED_GROUP_ORDER, FEED_GROUP_LABELS, type FeedGroupKey } from '../app/feedGroups'
import { useFeedGroupConfig } from '../app/feedGroupConfig'
import {
  setBgPlayEnabled,
  setLeaveMode,
  usePlaySession,
} from '../app/playSession'
import {
  compactAlwaysOnTop,
  setCompactAlwaysOnTop,
  desktopRuntime,
  useMainAlwaysOnTop,
  setMainAlwaysOnTop,
} from '../app/windowMode'
import { loadMutedDefault, saveMutedDefault } from '../app/playback'
import { getReleaseNotes } from '../app/changelog'
import { Icon } from '../components/Icon'
import { cacheApi, dlApi, coreDiagnosticsText, type CacheInfo } from '../api'
import { copyText } from '../app/clipboard'
import { useDlCfg } from '../app/dlStore'
import {
  BUILD_VERSION,
  autoCheckOn,
  formatAgo,
  isDesktop,
  readLastCheck,
  setAutoCheck,
  type UpdateInfo,
  type UpdateRecord,
} from '../app/update'
import {
  checkForUpdate,
  formatBytes,
  formatEta,
  formatSpeed,
  setPromptMode,
  showUpdateDialog,
  useUpdateDialog,
} from '../app/updateDialogStore'
import css from './pages.module.css'

function Switch({
  on,
  onChange,
  defaultOn = false,
  disabled = false,
}: {
  on?: boolean
  onChange?: (v: boolean) => void
  defaultOn?: boolean
  disabled?: boolean
}) {
  const [inner, setInner] = useState(defaultOn)
  const controlled = on !== undefined
  const value = controlled ? on : inner
  const toggle = () => {
    if (disabled) return
    const next = !value
    if (!controlled) setInner(next)
    onChange?.(next)
  }
  return (
    <button
      className={`${css.switch} ${value ? css.switchOn : ''} ${disabled ? css.switchDisabled : ''}`}
      onClick={toggle}
      disabled={disabled}
      aria-pressed={value}
    />
  )
}

function Row({ title, sub, control }: { title: string; sub?: string; control: React.ReactNode }) {
  return (
    <div className={css.row}>
      <div>
        <div className={css.rowTitle}>{title}</div>
        {sub && <div className={css.rowSub}>{sub}</div>}
      </div>
      {control}
    </div>
  )
}

/**
 * 导航栏配置：拖拽手柄或上下箭头排序，开关控制侧栏是否显示；
 * 顺序与启停持久化在 localStorage，SideNav 实时订阅。
 */
function NavConfigGroup() {
  const order = useNavConfig((s) => s.order)
  const hidden = useNavConfig((s) => s.hidden)
  const setEnabled = useNavConfig((s) => s.setEnabled)
  const move = useNavConfig((s) => s.move)
  const reorder = useNavConfig((s) => s.reorder)
  const reset = useNavConfig((s) => s.reset)

  const [dragTo, setDragTo] = useState<string | null>(null)
  const [overTo, setOverTo] = useState<string | null>(null)

  const enabledCount = order.filter((to) => !hidden[to]).length
  const isDefault =
    order.length === DEFAULT_NAV_ORDER.length &&
    order.every((to, i) => to === DEFAULT_NAV_ORDER[i]) &&
    enabledCount === order.length

  return (
    <>
      <div className={css.groupHead}>
        <div className={css.groupTitle}>导航栏</div>
        <button
          type="button"
          className={css.navReset}
          onClick={reset}
          disabled={isDefault}
        >
          恢复默认
        </button>
      </div>
      <div className={css.group}>
        {order.map((to, i) => {
          const item = MAIN_NAV.find((n) => n.to === to)
          if (!item) return null
          const off = Boolean(hidden[to])
          const lockLast = !off && enabledCount <= 1
          return (
            <div
              key={to}
              className={[
                css.row,
                css.navRow,
                off ? css.navOff : '',
                dragTo === to ? css.navDragging : '',
                overTo === to && dragTo && dragTo !== to ? css.navDrop : '',
              ].join(' ')}
              draggable
              onDragStart={(e) => {
                setDragTo(to)
                e.dataTransfer.effectAllowed = 'move'
                try {
                  e.dataTransfer.setData('text/plain', to)
                } catch {
                  /* 某些 WebView 对 setData 限制，忽略 */
                }
              }}
              onDragOver={(e) => {
                if (!dragTo || dragTo === to) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                if (overTo !== to) setOverTo(to)
              }}
              onDragLeave={() => {
                if (overTo === to) setOverTo(null)
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (dragTo && dragTo !== to) reorder(dragTo, to)
                setDragTo(null)
                setOverTo(null)
              }}
              onDragEnd={() => {
                setDragTo(null)
                setOverTo(null)
              }}
            >
              <div className={css.navName}>
                <span className={css.grip} aria-hidden title="拖拽排序">
                  <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor">
                    <circle cx="5" cy="3" r="1.4" />
                    <circle cx="11" cy="3" r="1.4" />
                    <circle cx="5" cy="8" r="1.4" />
                    <circle cx="11" cy="8" r="1.4" />
                    <circle cx="5" cy="13" r="1.4" />
                    <circle cx="11" cy="13" r="1.4" />
                  </svg>
                </span>
                <span className={css.navIco}>
                  <Icon name={item.icon} size={18} />
                </span>
                <span className={css.navLabel}>{item.label}</span>
              </div>

              <div className={css.navCtrls}>
                <div className={css.ordBtns}>
                  <button
                    type="button"
                    className={css.ordBtn}
                    aria-label={`上移${item.label}`}
                    disabled={i === 0}
                    onClick={() => move(to, -1)}
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none">
                      <path
                        d="m6 14 6-6 6 6"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={css.ordBtn}
                    aria-label={`下移${item.label}`}
                    disabled={i === order.length - 1}
                    onClick={() => move(to, 1)}
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none">
                      <path
                        d="m6 10 6 6 6-6"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                </div>
                <span title={lockLast ? '至少保留一个导航入口' : undefined}>
                  <Switch
                    on={!off}
                    disabled={lockLast}
                    onChange={(v) => setEnabled(to, v)}
                  />
                </span>
              </div>
            </div>
          )
        })}
      </div>
      <div className={css.navHint}>拖拽手柄或用箭头调整顺序，开关控制是否显示在左侧导航栏。</div>
    </>
  )
}

/** 标题栏配置：左上角品牌开关 + 右侧功能图标排序/显隐；头像固定，不参与配置。 */
function TopBarConfigGroup() {
  const brandVisible = useTopBarConfig((s) => s.brandVisible)
  const setBrandVisible = useTopBarConfig((s) => s.setBrandVisible)
  const order = useTopBarConfig((s) => s.order)
  const hidden = useTopBarConfig((s) => s.hidden)
  const setEnabled = useTopBarConfig((s) => s.setEnabled)
  const move = useTopBarConfig((s) => s.move)
  const reorder = useTopBarConfig((s) => s.reorder)
  const reset = useTopBarConfig((s) => s.reset)

  const [dragTo, setDragTo] = useState<TopBarActionKey | null>(null)
  const [overTo, setOverTo] = useState<TopBarActionKey | null>(null)

  const isDefault =
    brandVisible &&
    order.length === DEFAULT_TOPBAR_ACTION_ORDER.length &&
    order.every((key, i) => key === DEFAULT_TOPBAR_ACTION_ORDER[i]) &&
    order.every((key) => Boolean(hidden[key]) === Boolean(DEFAULT_TOPBAR_HIDDEN[key]))

  return (
    <>
      <div className={css.groupHead}>
        <div className={css.groupTitle}>标题栏</div>
        <button type="button" className={css.navReset} onClick={reset} disabled={isDefault}>
          恢复默认
        </button>
      </div>
      <div className={css.group}>
        <Row
          title="左上角应用标识"
          sub="显示 HG 图标和应用名称"
          control={<Switch on={brandVisible} onChange={setBrandVisible} />}
        />
        {order.map((key, i) => {
          const off = Boolean(hidden[key])
          return (
            <div
              key={key}
              className={[
                css.row,
                css.navRow,
                off ? css.navOff : '',
                dragTo === key ? css.navDragging : '',
                overTo === key && dragTo && dragTo !== key ? css.navDrop : '',
              ].join(' ')}
              draggable
              onDragStart={(e) => {
                setDragTo(key)
                e.dataTransfer.effectAllowed = 'move'
                try {
                  e.dataTransfer.setData('text/plain', key)
                } catch {
                  /* ignore */
                }
              }}
              onDragOver={(e) => {
                if (!dragTo || dragTo === key) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                if (overTo !== key) setOverTo(key)
              }}
              onDragLeave={() => {
                if (overTo === key) setOverTo(null)
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (dragTo && dragTo !== key) reorder(dragTo, key)
                setDragTo(null)
                setOverTo(null)
              }}
              onDragEnd={() => {
                setDragTo(null)
                setOverTo(null)
              }}
            >
              <div className={css.navName}>
                <span className={css.grip} aria-hidden title="拖拽排序">
                  <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor">
                    <circle cx="5" cy="3" r="1.4" />
                    <circle cx="11" cy="3" r="1.4" />
                    <circle cx="5" cy="8" r="1.4" />
                    <circle cx="11" cy="8" r="1.4" />
                    <circle cx="5" cy="13" r="1.4" />
                    <circle cx="11" cy="13" r="1.4" />
                  </svg>
                </span>
                <span className={css.navLabel}>{TOPBAR_ACTION_LABELS[key]}</span>
              </div>

              <div className={css.navCtrls}>
                <div className={css.ordBtns}>
                  <button
                    type="button"
                    className={css.ordBtn}
                    aria-label={`上移${TOPBAR_ACTION_LABELS[key]}`}
                    disabled={i === 0}
                    onClick={() => move(key, -1)}
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none">
                      <path
                        d="m6 14 6-6 6 6"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={css.ordBtn}
                    aria-label={`下移${TOPBAR_ACTION_LABELS[key]}`}
                    disabled={i === order.length - 1}
                    onClick={() => move(key, 1)}
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none">
                      <path
                        d="m6 10 6 6 6-6"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                </div>
                <Switch
                  on={!off}
                  disabled={(key === 'pin' || key === 'moyu') && !desktopRuntime}
                  onChange={(v) => setEnabled(key, v)}
                />
              </div>
            </div>
          )
        })}
      </div>
      <div className={css.navHint}>
        拖拽或用箭头排序，开关控制标题栏图标；头像固定在最右侧，不参与排序和隐藏。置顶和摸鱼仅桌面客户端生效。
      </div>
    </>
  )
}

/**
 * 推荐流分组配置：排序 + 启停，结构与导航配置一致；
 * FeedPage 订阅同一 store，实时刷新顶部 tab。
 */
function FeedGroupConfigGroup() {
  const order = useFeedGroupConfig((s) => s.order)
  const hidden = useFeedGroupConfig((s) => s.hidden)
  const setEnabled = useFeedGroupConfig((s) => s.setEnabled)
  const move = useFeedGroupConfig((s) => s.move)
  const reorder = useFeedGroupConfig((s) => s.reorder)
  const reset = useFeedGroupConfig((s) => s.reset)

  const [dragTo, setDragTo] = useState<FeedGroupKey | null>(null)
  const [overTo, setOverTo] = useState<FeedGroupKey | null>(null)

  const enabledCount = order.filter((key) => !hidden[key]).length
  const isDefault =
    order.length === DEFAULT_FEED_GROUP_ORDER.length &&
    order.every((key, i) => key === DEFAULT_FEED_GROUP_ORDER[i]) &&
    enabledCount === order.length

  return (
    <>
      <div className={css.groupHead}>
        <div className={css.groupTitle}>推荐分组</div>
        <button
          type="button"
          className={css.navReset}
          onClick={reset}
          disabled={isDefault}
        >
          恢复默认
        </button>
      </div>
      <div className={css.group}>
        {order.map((key, i) => {
          const label = FEED_GROUP_LABELS[key]
          const off = Boolean(hidden[key])
          const lockLast = !off && enabledCount <= 1
          return (
            <div
              key={key}
              className={[
                css.row,
                css.navRow,
                off ? css.navOff : '',
                dragTo === key ? css.navDragging : '',
                overTo === key && dragTo && dragTo !== key ? css.navDrop : '',
              ].join(' ')}
              draggable
              onDragStart={(e) => {
                setDragTo(key)
                e.dataTransfer.effectAllowed = 'move'
                try {
                  e.dataTransfer.setData('text/plain', key)
                } catch {
                  /* ignore */
                }
              }}
              onDragOver={(e) => {
                if (!dragTo || dragTo === key) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                if (overTo !== key) setOverTo(key)
              }}
              onDragLeave={() => {
                if (overTo === key) setOverTo(null)
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (dragTo && dragTo !== key) reorder(dragTo, key)
                setDragTo(null)
                setOverTo(null)
              }}
              onDragEnd={() => {
                setDragTo(null)
                setOverTo(null)
              }}
            >
              <div className={css.navName}>
                <span className={css.grip} aria-hidden>
                  <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor">
                    <circle cx="5" cy="3" r="1.4" />
                    <circle cx="11" cy="3" r="1.4" />
                    <circle cx="5" cy="8" r="1.4" />
                    <circle cx="11" cy="8" r="1.4" />
                    <circle cx="5" cy="13" r="1.4" />
                    <circle cx="11" cy="13" r="1.4" />
                  </svg>
                </span>
                <span className={css.navLabel}>{label}</span>
              </div>

              <div className={css.navCtrls}>
                <div className={css.ordBtns}>
                  <button
                    type="button"
                    className={css.ordBtn}
                    aria-label={`上移${label}`}
                    disabled={i === 0}
                    onClick={() => move(key, -1)}
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none">
                      <path
                        d="m6 14 6-6 6 6"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={css.ordBtn}
                    aria-label={`下移${label}`}
                    disabled={i === order.length - 1}
                    onClick={() => move(key, 1)}
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none">
                      <path
                        d="m6 10 6 6 6-6"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                </div>
                <Switch
                  on={!off}
                  disabled={lockLast}
                  onChange={(v) => setEnabled(key, v)}
                />
              </div>
            </div>
          )
        })}
      </div>
      <div className={css.navHint}>拖拽手柄或用箭头调整顺序，开关控制是否显示在推荐流顶部。</div>
    </>
  )
}

/**
 * 关于 / 更新（照旧工程的做法）：标题行里塞「名字 + 版本胶囊 + 状态文字」，
 * 右侧三个动作：查看更新日志 / 下载并安装 / 检查更新；
 * 错误和下载进度另起一行，不挤状态文字。
 */
function AboutGroup() {
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [prog, setProg] = useState('')
  const [last, setLast] = useState<UpdateRecord | null>(() => readLastCheck())
  const [auto, setAuto] = useState(() => autoCheckOn())
  const [logOpen, setLogOpen] = useState(false)
  const [diagMsg, setDiagMsg] = useState('')
  const [diagBusy, setDiagBusy] = useState(false)
  const upd = useUpdateDialog()
  const currentNotes = getReleaseNotes(BUILD_VERSION)
  const updateBusy =
    busy ||
    upd.status === 'checking' ||
    upd.status === 'downloading' ||
    upd.status === 'installing' ||
    upd.status === 'restarting'

  const copyDiagnostics = async () => {
    if (diagBusy) return
    setDiagBusy(true)
    setDiagMsg('正在收集内核诊断…')
    try {
      const text = await Promise.race([
        coreDiagnosticsText(),
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 8000)),
      ])
      if (!text) {
        setDiagMsg('诊断读取超时或当前环境不支持，请稍后重试')
        return
      }
      await copyText(`HG Desktop v${BUILD_VERSION}\n${text}`)
      setDiagMsg('内核诊断已复制，可直接粘贴发送')
    } catch {
      setDiagMsg('复制失败，请检查浏览器剪贴板权限后重试')
    } finally {
      setDiagBusy(false)
    }
  }

  // 打开设置时接上启动静默检查的结果，别让人以为没查过
  useEffect(() => {
    const rec = readLastCheck()
    if (!rec) return
    setLast(rec)
    if (rec.state === 'available') {
      setInfo({ available: true, current: BUILD_VERSION, version: rec.version, notes: rec.notes })
    }
  }, [])

  useEffect(() => {
    if (!logOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLogOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [logOpen])

  const progressText = (() => {
    if (upd.status === 'downloading' && upd.progress) {
      const p = upd.progress
      const sizeText =
        p.total > 0 ? `${formatBytes(p.done)} / ${formatBytes(p.total)}` : formatBytes(p.done)
      const speed = formatSpeed(upd.speedBps)
      return `下载中 ${p.percent}% · ${sizeText}${speed ? ` · ${speed}` : ''} · ${formatEta(upd.etaSec)}`
    }
    if (upd.status === 'ready') return '更新包已下载完成，重启后完成安装'
    if (upd.status === 'installing') return '正在安装并重启…'
    if (upd.status === 'restarting') return '安装完成，正在重启…'
    return prog
  })()

  const stateText = (() => {
    if (upd.status === 'downloading') return `正在下载 ${upd.info?.version ?? ''}`.trim()
    if (upd.status === 'ready') return '更新已下载，等待重启'
    if (upd.status === 'installing' || upd.status === 'restarting') return '正在更新并重启'
    if (upd.status === 'available' && upd.info?.available) {
      return `发现新版本 ${upd.info.version}`
    }
    if (upd.status === 'latest') return '已是最新'
    if (info) {
      if (info.available) return `发现新版本 ${info.version}`
      return '已是最新'
    }
    if (err || upd.status === 'error') return '检查失败'
    if (!last) return '还没检查过'
    if (last.state === 'available') return `上次检查发现 ${last.version}（${formatAgo(last.at)}）`
    if (last.state === 'latest') return `已是最新版本（${formatAgo(last.at)}检查）`
    return `上次检查失败：${last.error || '未知原因'}`
  })()

  const updateVersion = upd.info?.version ?? info?.version ?? ''
  const updateCtaLabel =
    upd.status === 'ready'
      ? '重启更新'
      : upd.status === 'downloading'
        ? `下载中 ${upd.progress?.percent ?? 0}%`
        : upd.status === 'installing' || upd.status === 'restarting'
          ? '正在更新…'
          : `下载并安装 ${updateVersion}`.trim()
  const updateCtaDisabled =
    busy ||
    upd.status === 'checking' ||
    upd.status === 'installing' ||
    upd.status === 'restarting'

  const doCheck = async () => {
    if (updateBusy) return
    if (!isDesktop()) {
      setErr('浏览器预览里查不了更新，请在客户端里操作')
      return
    }
    setBusy(true)
    setErr('')
    setProg('')
    const result = await checkForUpdate(true)
    const record = readLastCheck()
    setLast(record)
    if (result) {
      setInfo(result)
    } else if (record?.state === 'error') {
      setErr(record.error || '检查更新失败')
    }
    setBusy(false)
  }

  return (
    <>
      <div className={css.groupTitle}>关于</div>
      <div className={css.group}>
        <div className={css.row}>
          <div style={{ minWidth: 0 }}>
            <div className={`${css.rowTitle} ${css.verRow}`}>
              <span>HG Desktop</span>
              <span className={css.verPill}>v{BUILD_VERSION}</span>
              <span className={css.updState}>{stateText}</span>
            </div>
            {err || upd.status === 'error' ? (
              <div className={`${css.rowSub} ${css.updErr}`}>{err || '更新失败，请在弹窗中重试'}</div>
            ) : null}
            {diagMsg ? <div className={css.rowSub}>{diagMsg}</div> : null}
            {progressText ? <div className={css.rowSub}>{progressText}</div> : null}
          </div>
          <div className={css.updActs}>
            <button className={css.updLogLink} onClick={() => setLogOpen(true)}>
              查看更新日志
              <svg viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="m9.5 5.5 6.5 6.5-6.5 6.5"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <button
              className={css.updLogLink}
              onClick={() => void copyDiagnostics()}
              disabled={diagBusy}
            >
              {diagBusy ? '正在复制…' : '复制内核诊断'}
            </button>
            {info?.available || upd.info?.available ? (
              <button
                className={css.updBtn}
                onClick={showUpdateDialog}
                disabled={updateCtaDisabled}
              >
                {updateCtaLabel}
              </button>
            ) : null}
            <button className={css.updBtn} onClick={() => void doCheck()} disabled={updateBusy}>
              {upd.status === 'checking' || busy ? '检查中…' : '检查更新'}
            </button>
          </div>
        </div>

        <Row
          title="自动检查更新"
          sub="启动 5 秒后静默查一次，只提示不自动装"
          control={
            <div className={css.seg}>
              <button
                className={auto ? css.segOn : ''}
                onClick={() => {
                  setAuto(true)
                  setAutoCheck(true)
                }}
              >
                开
              </button>
              <button
                className={!auto ? css.segOn : ''}
                onClick={() => {
                  setAuto(false)
                  setAutoCheck(false)
                }}
              >
                关
              </button>
            </div>
          }
        />

        <Row
          title="发现新版本时"
          sub={
            upd.promptMode === 'dialog'
              ? '直接弹出更新窗口，展示更新日志和下载进度'
              : '不打断当前操作，只在标题栏右上角显示新版本入口'
          }
          control={
            <div className={css.seg}>
              <button
                className={upd.promptMode === 'dialog' ? css.segOn : ''}
                onClick={() => setPromptMode('dialog')}
              >
                自动弹窗
              </button>
              <button
                className={upd.promptMode === 'badge' ? css.segOn : ''}
                onClick={() => setPromptMode('badge')}
              >
                标题栏提示
              </button>
            </div>
          }
        />
      </div>

      {logOpen ? (
        <div className={css.logMask} onClick={() => setLogOpen(false)}>
          <div className={css.logDlg} onClick={(e) => e.stopPropagation()} role="dialog">
            <div className={css.logHead}>
              <div>
                <div className={css.logTitle}>更新日志</div>
                <div className={css.logSub}>
                  当前 v{BUILD_VERSION}
                  {info?.available ? ` · 可更新到 v${info.version}` : ''}
                </div>
              </div>
              <button className={css.logX} onClick={() => setLogOpen(false)} aria-label="关闭">
                <svg viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="M6.6 6.6 17.4 17.4M17.4 6.6 6.6 17.4"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>
            <div className={css.logBody}>
              {info?.available && info.notes ? (
                <div className={css.logSec}>
                  <div className={css.logSecT}>新版本 v{info.version} 更新日志</div>
                  <div className={css.logNotes}>{info.notes}</div>
                </div>
              ) : null}
              <div className={css.logSec}>
                <div className={css.logSecT}>本版本 v{BUILD_VERSION}</div>
                {currentNotes ? (
                  currentNotes.map((group, groupIndex) => (
                    <div className={css.logGroup} key={`${group.title ?? 'notes'}-${groupIndex}`}>
                      {group.title ? <div className={css.logGroupT}>{group.title}</div> : null}
                      <ul>
                        {group.items.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ))
                ) : (
                  <div className={css.logNotes}>当前版本暂无内置更新日志。</div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}

const GB = 1024 * 1024 * 1024
const MB = 1024 * 1024

function formatCacheSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes >= GB) return `${(bytes / GB).toFixed(bytes >= 10 * GB ? 0 : 1)} GB`
  if (bytes >= MB) return `${(bytes / MB).toFixed(bytes >= 100 * MB ? 0 : 1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

const VIDEO_LIMIT_OPTIONS = [
  { value: 1 * GB, label: '1 GB' },
  { value: 2 * GB, label: '2 GB' },
  { value: 4 * GB, label: '4 GB' },
  { value: 8 * GB, label: '8 GB' },
  { value: 16 * GB, label: '16 GB' },
  { value: 32 * GB, label: '32 GB' },
  { value: 0, label: '不限' },
]

const COVER_LIMIT_OPTIONS = [
  { value: 128 * MB, label: '128 MB' },
  { value: 256 * MB, label: '256 MB' },
  { value: 512 * MB, label: '512 MB' },
  { value: GB, label: '1 GB' },
  { value: 2 * GB, label: '2 GB' },
  { value: 0, label: '不限' },
]

function cacheLimitLabel(bytes: number): string {
  return bytes > 0 ? formatCacheSize(bytes) : '不限'
}

function CacheLimitSelect({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string
  value: number
  options: { value: number; label: string }[]
  disabled: boolean
  onChange: (bytes: number) => void
}) {
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ top: 0, right: 0, minWidth: 104 })

  const extra = options.some((item) => item.value === value)
    ? null
    : { value, label: cacheLimitLabel(value) }
  const allOptions = extra ? [extra, ...options] : options
  const currentLabel = allOptions.find((item) => item.value === value)?.label ?? cacheLimitLabel(value)

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return
    const rect = buttonRef.current.getBoundingClientRect()
    const menuHeight = menuRef.current?.offsetHeight ?? 0
    const spaceBelow = window.innerHeight - rect.bottom
    const openUp = spaceBelow < menuHeight + 10 && rect.top > menuHeight + 10
    setPos({
      top: openUp ? Math.max(8, rect.top - menuHeight - 6) : rect.bottom + 6,
      right: Math.max(8, window.innerWidth - rect.right),
      minWidth: Math.max(104, rect.width),
    })
  }, [open, allOptions.length])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const close = () => setOpen(false)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`${css.cacheSelect} ${open ? css.cacheSelectOpen : ''}`}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{currentLabel}</span>
        <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
          <path
            d="M7 10l5 5 5-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className={css.cacheMenu}
            role="listbox"
            aria-label={label}
            style={{ top: pos.top, right: pos.right, minWidth: pos.minWidth }}
          >
            {allOptions.map((item) => {
              const selected = item.value === value
              return (
                <button
                  key={`${item.value}-${item.label}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`${css.cacheOption} ${selected ? css.cacheOptionSelected : ''}`}
                  onClick={() => {
                    onChange(item.value)
                    setOpen(false)
                  }}
                >
                  <span>{item.label}</span>
                  {selected && (
                    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                      <path
                        d="M5 12.5l4.2 4.2L19 7"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </button>
              )
            })}
          </div>,
          document.body,
        )}
    </>
  )
}

/** 本地播放分片/封面缓存：容量上限、占用统计和一键清理；不影响用户主动下载的剧集。 */
function CacheGroup() {
  const [cache, setCache] = useState<CacheInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    let alive = true
    void cacheApi
      .info()
      .then((info) => {
        if (alive) setCache(info)
      })
      .catch(() => {
        /* 内核未启动或浏览器预览时保持禁用态 */
      })
    return () => {
      alive = false
    }
  }, [])

  const updateLimit = async (payload: { video_bytes?: number; cover_bytes?: number }) => {
    if (busy) return
    setBusy(true)
    setMsg('正在保存缓存上限…')
    try {
      setCache(await cacheApi.config(payload))
      setMsg('缓存上限已保存')
    } catch {
      setMsg('保存失败，请确认桌面内核已启动')
    } finally {
      setBusy(false)
    }
  }

  const clearAll = async () => {
    if (busy) return
    setBusy(true)
    setMsg('正在清理缓存…')
    try {
      const result = await cacheApi.clear('all')
      setCache(result)
      setMsg(`已清理 ${formatCacheSize(result.freed_video + result.freed_cover)} 缓存`)
    } catch {
      setMsg('清理失败，请确认桌面内核已启动')
    } finally {
      setBusy(false)
    }
  }

  const disabled = busy || !cache

  return (
    <>
      <div className={css.groupTitle}>缓存</div>
      <div className={css.group}>
        <Row
          title="播放缓存上限"
          sub={
            cache
              ? `当前 ${formatCacheSize(cache.video_bytes)} · ${cache.video_files} 个缓存文件；超限后自动清理最久未使用的内容`
              : '播放分片缓存上限，浏览器预览不可用'
          }
          control={
            <CacheLimitSelect
              label="播放缓存上限"
              value={cache?.video_limit ?? 0}
              options={VIDEO_LIMIT_OPTIONS}
              disabled={disabled}
              onChange={(video_bytes) => void updateLimit({ video_bytes })}
            />
          }
        />
        <Row
          title="封面缓存上限"
          sub={
            cache
              ? `当前 ${formatCacheSize(cache.cover_bytes)} · ${cache.cover_files} 张封面`
              : '剧集封面图片缓存上限，浏览器预览不可用'
          }
          control={
            <CacheLimitSelect
              label="封面缓存上限"
              value={cache?.cover_limit ?? 0}
              options={COVER_LIMIT_OPTIONS}
              disabled={disabled}
              onChange={(cover_bytes) => void updateLimit({ cover_bytes })}
            />
          }
        />
        <Row
          title="清空缓存"
          sub={msg || '只清理播放分片和封面缓存，不会删除下载目录里的剧集文件'}
          control={
            <button type="button" className={css.dirBtn} disabled={disabled} onClick={() => void clearAll()}>
              {busy ? '处理中…' : '立即清空'}
            </button>
          }
        />
      </div>
    </>
  )
}

/** 设置页：分组 + 开关。 */
export function SettingsPage() {
  useRefreshNonce('settings')
  const themeMode = useTheme((s) => s.mode)
  const setThemeMode = useTheme((s) => s.setMode)
  const dl = useDlCfg()
  const [pickingDir, setPickingDir] = useState(false)
  const playSession = usePlaySession()
  const [compactTop, setCompactTop] = useState(compactAlwaysOnTop())
  const mainTop = useMainAlwaysOnTop()
  const [mutedDefault, setMutedDefault] = useState(loadMutedDefault())

  const chooseDir = async () => {
    if (pickingDir) return
    setPickingDir(true)
    try {
      const r = await dlApi.pickDir(dl.dir)
      // 用户在系统面板取消时 path 为空，保留原目录
      if (r.path) dl.set({ dir: r.abs || r.path })
    } catch {
      /* 内核不支持选目录时静默，保留手动配置 */
    } finally {
      setPickingDir(false)
    }
  }

  return (
    <div className={css.page}>
      <div className="scroll-area" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <div className={css.settingsWrap}>
          <h1 className={css.title} style={{ margin: '6px 0 2px' }}>
            设置
          </h1>

          <div className={css.groupTitle}>外观</div>
          <div className={css.group}>
            <Row
              title="主题模式"
              sub="浅色、深色，或跟随系统外观自动切换"
              control={
                <div className={css.seg} role="group" aria-label="主题模式">
                  {(
                    [
                      ['light', '浅色'],
                      ['dark', '深色'],
                      ['auto', '自动'],
                    ] as const
                  ).map(([v, label]) => (
                    <button
                      key={v}
                      type="button"
                      className={themeMode === v ? css.segOn : ''}
                      aria-pressed={themeMode === v}
                      onClick={() => setThemeMode(v)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              }
            />
          </div>

          <TopBarConfigGroup />

          <NavConfigGroup />

          <FeedGroupConfigGroup />

          <div className={css.groupTitle}>播放</div>
          <div className={css.group}>
            <Row
              title="默认静音起播"
              sub="新打开的播放页与推荐流默认无声；关闭此开关即恢复有声起播"
              control={
                <Switch
                  on={mutedDefault}
                  onChange={(v) => {
                    setMutedDefault(v)
                    saveMutedDefault(v)
                  }}
                />
              }
            />
            <Row
              title="离开页面时小窗续播"
              sub="返回或切到其他页面后，保留可拖动小窗或一张续播卡片"
              control={
                <Switch
                  on={playSession.enabled}
                  onChange={(v) => setBgPlayEnabled(v)}
                />
              }
            />
            {playSession.enabled ? (
              <Row
                title="离开方式"
                sub="边逛边看：小窗带画面常驻；暂存进度：保存位置并生成一键恢复卡片"
                control={
                  <div className={css.seg} role="group" aria-label="离开方式">
                    <button
                      type="button"
                      className={playSession.mode === 'watch' ? css.segOn : ''}
                      aria-pressed={playSession.mode === 'watch'}
                      onClick={() => setLeaveMode('watch')}
                    >
                      边逛边看
                    </button>
                    <button
                      type="button"
                      className={playSession.mode === 'resume' ? css.segOn : ''}
                      aria-pressed={playSession.mode === 'resume'}
                      onClick={() => setLeaveMode('resume')}
                    >
                      暂存进度
                    </button>
                  </div>
                }
              />
            ) : null}
            <Row
              title="迷你窗置顶"
              sub="桌面端 compact 迷你播放窗始终悬浮在其他窗口之前（应用内小窗不受影响）"
              control={
                <Switch
                  on={compactTop}
                  onChange={(v) => {
                    setCompactTop(v)
                    setCompactAlwaysOnTop(v)
                  }}
                />
              }
            />
            <Row
              title="窗口置顶"
              sub={
                desktopRuntime
                  ? '主窗口始终悬浮在其他应用之上；开启后竖屏/常规窗也保持置顶，小窗另受上方开关控制'
                  : '仅桌面客户端生效，浏览器预览不可用'
              }
              control={
                <Switch
                  on={mainTop}
                  disabled={!desktopRuntime}
                  onChange={(v) => setMainAlwaysOnTop(v)}
                />
              }
            />
          </div>

          <div className={css.groupTitle}>下载</div>
          <div className={css.group}>
            <Row
              title="下载清晰度"
              sub="按所选档位向片源取流，实际分辨率以上游提供为准"
              control={
                <div className={css.seg}>
                  {(
                    [
                      ['540p', '540P'],
                      ['720p', '720P'],
                      ['1080p', '1080P'],
                    ] as const
                  ).map(([v, label]) => (
                    <button
                      key={v}
                      type="button"
                      className={dl.quality === v ? css.segOn : ''}
                      aria-pressed={dl.quality === v}
                      onClick={() => dl.set({ quality: v })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              }
            />
            <Row
              title="解密为 MP4"
              sub="边下边解密成可直接播放的文件"
              control={<Switch on={dl.decrypt} onChange={(v) => dl.set({ decrypt: v })} />}
            />
            <Row
              title="下载海报与剧集信息"
              sub="生成 poster.jpg 与 tvshow.nfo"
              control={
                <Switch
                  on={dl.cover && dl.info}
                  onChange={(v) => dl.set({ cover: v, info: v })}
                />
              }
            />
            <Row
              title="全部下完自动合并"
              sub="整部任务成功后用 ffmpeg 无损拼接为一个合集文件"
              control={
                <Switch
                  on={dl.mergeAfter}
                  onChange={(v) => dl.set({ mergeAfter: v })}
                />
              }
            />
            <Row
              title="合并后移除原分集"
              sub="校验合集正常后，把被合并的分集移到系统废纸篓（可恢复）"
              control={
                <Switch
                  on={dl.trashSources}
                  onChange={(v) => dl.set({ trashSources: v })}
                />
              }
            />
            <Row
              title="下载目录"
              sub={dl.dir}
              control={
                <button className={css.dirBtn} disabled={pickingDir} onClick={() => void chooseDir()}>
                  {pickingDir ? '选择中…' : '更改'}
                </button>
              }
            />
            <Row
              title="下载悬浮进度"
              sub="有任务时在右下角显示实时进度卡片"
              control={
                <Switch
                  on={dl.floatProgress}
                  onChange={(v) => dl.set({ floatProgress: v })}
                />
              }
            />
            <Row
              title="完成通知"
              sub="整部剧下载完成后弹出提醒，可直接打开目录"
              control={
                <Switch on={dl.notifyDone} onChange={(v) => dl.set({ notifyDone: v })} />
              }
            />
            <Row
              title="完成提示音"
              sub="下载完成时播放两声提示音，可与通知分开开关"
              control={
                <Switch on={dl.notifySound} onChange={(v) => dl.set({ notifySound: v })} />
              }
            />
          </div>

          <CacheGroup />
          <AboutGroup />
        </div>
      </div>
    </div>
  )
}
