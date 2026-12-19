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
  type UpdateRecord,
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

  const stateText = (() => {
    if (info) {
      if (info.available) return `发现新版本 ${info.version}`
      return '已是最新'
    }
    if (err) return '检查失败'
    if (!last) return '还没检查过'
    if (last.state === 'available') return `上次检查发现 ${last.version}（${formatAgo(last.at)}）`
    if (last.state === 'latest') return `已是最新版本（${formatAgo(last.at)}检查）`
    return `上次检查失败：${last.error || '未知原因'}`
  })()

  const doCheck = async () => {
    if (busy) return
    if (!isDesktop()) {
      setErr('浏览器预览里查不了更新，请在客户端里操作')
      return
    }
    setBusy(true)
    setErr('')
    setInfo(null)
    setProg('')
    try {
      setInfo(await checkUpdate())
    } catch (e) {
      setErr(String((e as Error)?.message || e).replace(/^Error:\s*/, ''))
    } finally {
      setLast(readLastCheck())
      setBusy(false)
    }
  }

  const doInstall = async () => {
    if (busy) return
    setBusy(true)
    setErr('')
    setProg('准备下载…')
    try {
      await installUpdate((p) => {
        if (p.installed) {
          setProg('安装完成，正在重启…')
          return
        }
        if (p.percent) setProg(`下载中 ${p.percent}%`)
      })
    } catch (e) {
      setErr(String((e as Error)?.message || e).replace(/^Error:\s*/, ''))
      setProg('')
      setBusy(false)
    }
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
            {err ? <div className={`${css.rowSub} ${css.updErr}`}>{err}</div> : null}
            {prog ? <div className={css.rowSub}>{prog}</div> : null}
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
            {info?.available ? (
              <button className={css.updBtn} onClick={() => void doInstall()} disabled={busy}>
                下载并安装 {info.version}
              </button>
            ) : null}
            <button className={css.updBtn} onClick={() => void doCheck()} disabled={busy}>
              {busy ? '检查中…' : '检查更新'}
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
                <ul>
                  <li>排行榜行按红果 App 重做：封面名次角标、热评、预告条与预约</li>
                  <li>评论与剧评支持字节系表情</li>
                  <li>接入在线更新：查新版本、下载安装、装完自动重启</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}

/** 设置页：分组 + 开关。播放/下载里的开关还没接真实配置，先按界面骨架留着。 */
export function SettingsPage() {
  useRefreshNonce('settings')
  const { theme, toggle } = useTheme()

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

          <AboutGroup />
        </div>
      </div>
    </div>
  )
}
