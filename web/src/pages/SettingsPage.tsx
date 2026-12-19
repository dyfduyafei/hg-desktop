import { useEffect, useState } from 'react'
import { useRefreshNonce } from '../app/navStore'
import { useTheme } from '../app/themeStore'
import {
  BUILD_VERSION,
  autoCheckOn,
  checkUpdate,
  formatAgo,
  installUpdate,
  isDesktop,
  readLastCheck,
  setAutoCheck,
  type UpdateInfo,
} from '../app/update'
import css from './pages.module.css'

function Switch({
  on,
  onChange,
  defaultOn = false,
}: {
  on?: boolean
  onChange?: (v: boolean) => void
  defaultOn?: boolean
}) {
  const [inner, setInner] = useState(defaultOn)
  const controlled = on !== undefined
  const value = controlled ? on : inner
  const toggle = () => {
    const next = !value
    if (!controlled) setInner(next)
    onChange?.(next)
  }
  return (
    <button
      className={`${css.switch} ${value ? css.switchOn : ''}`}
      onClick={toggle}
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

/** 关于区的更新状态机：没查 / 正在查 / 最新 / 有新版本 / 出错 / 正在下载 */
type UpdPhase = 'idle' | 'checking' | 'latest' | 'available' | 'error' | 'downloading'

function UpdateRow() {
  const [phase, setPhase] = useState<UpdPhase>('idle')
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [percent, setPercent] = useState(0)
  const [err, setErr] = useState('')
  const [last, setLast] = useState(readLastCheck())

  // 打开设置页时把静默检查的结果接上，别让用户以为没查过
  useEffect(() => {
    const rec = readLastCheck()
    if (!rec) return
    setLast(rec)
    if (rec.state === 'available' && rec.version) {
      setPhase('available')
      setInfo({ available: true, current: BUILD_VERSION, version: rec.version, notes: rec.notes })
    } else if (rec.state === 'latest') {
      setPhase('latest')
    }
  }, [])

  const busy = phase === 'checking' || phase === 'downloading'

  const doCheck = async () => {
    if (busy) return
    if (!isDesktop()) {
      setPhase('error')
      setErr('浏览器预览里查不了更新，请在客户端里点')
      return
    }
    setPhase('checking')
    setErr('')
    try {
      const r = await checkUpdate()
      setInfo(r)
      setLast(readLastCheck())
      setPhase(r.available ? 'available' : 'latest')
    } catch (e) {
      setErr(String((e as Error)?.message || e))
      setPhase('error')
      setLast(readLastCheck())
    }
  }

  const doInstall = async () => {
    if (busy) return
    setPhase('downloading')
    setPercent(0)
    try {
      await installUpdate((p) => setPercent(p.installed ? 100 : p.percent))
    } catch (e) {
      setErr(String((e as Error)?.message || e))
      setPhase('error')
    }
  }

  const sub =
    phase === 'checking'
      ? '正在查询 GitHub 上的最新版本…'
      : phase === 'downloading'
        ? `正在下载并安装 ${info?.version ?? ''} · ${percent}%`
        : phase === 'available'
          ? `发现新版本 ${info?.version}，当前 ${info?.current ?? BUILD_VERSION}`
          : phase === 'latest'
            ? `当前 ${info?.current ?? BUILD_VERSION} · 已是最新`
            : phase === 'error'
              ? err || '检查失败'
              : `当前 ${BUILD_VERSION}${last ? ` · ${formatAgo(last.at)}检查过` : ''}`

  return (
    <div className={css.row}>
      <div style={{ minWidth: 0 }}>
        <div className={css.rowTitle}>
          HG Desktop
          {info?.available && <span className={css.updBadge}>新版本</span>}
        </div>
        <div className={css.rowSub}>{sub}</div>
        {(phase === 'downloading' || (phase === 'available' && percent > 0)) && (
          <div className={css.updTrack}>
            <div className={css.updBar} style={{ width: `${Math.max(2, percent)}%` }} />
          </div>
        )}
      </div>
      <div className={css.updActs}>
        <button className={css.updBtn} onClick={doCheck} disabled={busy}>
          {phase === 'checking' ? '检查中…' : '检查更新'}
        </button>
        {phase === 'available' && (
          <button className={`${css.updBtn} ${css.updGo}`} onClick={doInstall}>
            立即更新
          </button>
        )}
        {phase === 'downloading' && <span className={css.rowSub}>{percent}%</span>}
      </div>
    </div>
  )
}

/** 设置页：分组 + 开关。播放/下载里的开关还没接真实配置，先按界面骨架留着。 */
export function SettingsPage() {
  useRefreshNonce('settings')
  const { theme, toggle } = useTheme()
  const [autoCheck, setAuto] = useState(autoCheckOn())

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
              title="深色模式"
              sub="切换浅色 / 深色外观，选择会自动记住"
              control={<Switch on={theme === 'dark'} onChange={toggle} />}
            />
          </div>

          <div className={css.groupTitle}>播放</div>
          <div className={css.group}>
            <Row title="默认静音起播" control={<Switch />} />
            <Row title="小窗置顶" sub="切出后仍悬浮在最前" control={<Switch defaultOn />} />
          </div>

          <div className={css.groupTitle}>下载</div>
          <div className={css.group}>
            <Row title="解密为 MP4" sub="边下边解密成可直接播放的文件" control={<Switch defaultOn />} />
            <Row title="下载海报与剧集信息" sub="生成 poster.jpg 与 tvshow.nfo" control={<Switch defaultOn />} />
          </div>

          <div className={css.groupTitle}>更新</div>
          <div className={css.group}>
            <UpdateRow />
            <Row
              title="启动时自动检查更新"
              sub="只查有没有新版本，不会自己下载或安装"
              control={
                <Switch
                  on={autoCheck}
                  onChange={(v) => {
                    setAuto(v)
                    setAutoCheck(v)
                  }}
                />
              }
            />
          </div>
        </div>
      </div>
    </div>
  )
}
