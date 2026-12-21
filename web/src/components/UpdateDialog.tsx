import { useEffect } from 'react'
import { getReleaseNotes } from '../app/changelog'
import { BUILD_VERSION } from '../app/update'
import {
  checkForUpdate,
  dismissUpdateDialog,
  formatBytes,
  formatEta,
  formatSpeed,
  startInstall,
  useUpdateDialog,
} from '../app/updateDialogStore'

function Notes({ version, remoteNotes }: { version?: string | null; remoteNotes?: string | null }) {
  if (remoteNotes?.trim()) {
    return <div className="hgUpdNotes">{remoteNotes.trim()}</div>
  }

  const localNotes = version ? getReleaseNotes(version) : null
  if (!localNotes?.length) {
    return <div className="hgUpdNotes">本次更新包含稳定性与兼容性改进。</div>
  }

  return (
    <div className="hgUpdLocal">
      {localNotes.map((group, index) => (
        <section className="hgUpdGroup" key={`${group.title ?? 'notes'}-${index}`}>
          {group.title ? <h4>{group.title}</h4> : null}
          <ul>
            {group.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

export default function UpdateDialog() {
  const dlg = useUpdateDialog()

  const closable =
    dlg.status === 'available' ||
    dlg.status === 'latest' ||
    dlg.status === 'error' ||
    dlg.status === 'idle'

  useEffect(() => {
    if (!dlg.open || !closable) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismissUpdateDialog()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dlg.open, closable])

  if (!dlg.open) return null

  const version = dlg.info?.version
  const progress = dlg.progress
  const percent = progress?.percent ?? 0
  const downloading = dlg.status === 'downloading'
  const installing = dlg.status === 'installing'
  const restarting = dlg.status === 'restarting'
  const busy = downloading || installing || restarting
  const indeterminate = downloading && (!progress?.total || progress.total <= 0)

  const title = (() => {
    switch (dlg.status) {
      case 'checking':
        return '正在检查更新'
      case 'available':
        return `发现新版本 v${version ?? ''}`
      case 'downloading':
        return `正在下载 v${version ?? ''}`
      case 'installing':
        return '正在安装更新'
      case 'restarting':
        return '更新完成，正在重启'
      case 'latest':
        return '已是最新版本'
      case 'error':
        return '更新未完成'
      default:
        return '软件更新'
    }
  })()

  const subtitle = (() => {
    if (dlg.status === 'available') return `当前 v${BUILD_VERSION} · 更新后自动重启`
    if (downloading) return '下载完成后会自动安装并重启，请勿关闭应用'
    if (installing) return '正在替换应用文件，完成后将自动重启'
    if (restarting) return '应用即将重新打开'
    if (dlg.status === 'latest') return `当前版本 v${BUILD_VERSION}`
    return ''
  })()

  return (
    <div className="hgUpdMask" role="presentation">
      <div
        className="hgUpdDlg"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="hgUpdHead">
          <div className="hgUpdHeadText">
            <div className="hgUpdTitle">{title}</div>
            {subtitle ? <div className="hgUpdSub">{subtitle}</div> : null}
          </div>
          {closable ? (
            <button
              type="button"
              className="hgUpdX"
              onClick={dismissUpdateDialog}
              aria-label="关闭更新窗口"
            >
              <svg viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M6.6 6.6 17.4 17.4M17.4 6.6 6.6 17.4"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          ) : null}
        </div>

        <div className="hgUpdBody">
          {dlg.status === 'checking' ? (
            <div className="hgUpdLoading">
              <span className="hgUpdSpinner" />
              <span>正在连接更新服务器…</span>
            </div>
          ) : null}

          {dlg.status === 'available' ? (
            <Notes version={version} remoteNotes={dlg.info?.notes} />
          ) : null}

          {downloading || installing || restarting ? (
            <div className="hgUpdProgressWrap">
              <div className="hgUpdBar">
                <div
                  className={`hgUpdFill${indeterminate ? ' hgUpdFillIndeterminate' : ''}`}
                  style={{ width: indeterminate ? '38%' : `${Math.max(2, percent)}%` }}
                />
              </div>

              <div className="hgUpdProgressMeta">
                <b>
                  {installing
                    ? '正在安装…'
                    : restarting
                      ? '即将重启…'
                      : indeterminate
                        ? '正在下载…'
                        : `${percent}%`}
                </b>
                {downloading && progress ? (
                  <span>
                    {progress.total > 0
                      ? `${formatBytes(progress.done)} / ${formatBytes(progress.total)}`
                      : formatBytes(progress.done)}
                    {formatSpeed(dlg.speedBps) ? ` · ${formatSpeed(dlg.speedBps)}` : ''}
                  </span>
                ) : null}
              </div>

              {downloading ? (
                <div className="hgUpdEta">{formatEta(dlg.etaSec)}</div>
              ) : (
                <div className="hgUpdEta">
                  {installing ? '正在写入新版本，通常只需几秒' : '请稍候，应用会自动重新打开'}
                </div>
              )}
            </div>
          ) : null}

          {dlg.status === 'latest' ? (
            <div className="hgUpdNotes">当前已经是最新版本，无需更新。</div>
          ) : null}

          {dlg.status === 'error' ? (
            <div className="hgUpdError">
              <div className="hgUpdErrorText">{dlg.error || '更新失败，请稍后重试。'}</div>
              <div className="hgUpdErrorHint">已下载的内容不会影响当前版本，可重新检查后再试。</div>
            </div>
          ) : null}
        </div>

        <div className="hgUpdFoot">
          {dlg.status === 'available' ? (
            <>
              <button type="button" className="hgUpdBtn" onClick={dismissUpdateDialog}>
                稍后再说
              </button>
              <button type="button" className="hgUpdPrimary" onClick={() => void startInstall()}>
                立即更新并重启
              </button>
            </>
          ) : null}

          {dlg.status === 'latest' ? (
            <button type="button" className="hgUpdPrimary" onClick={dismissUpdateDialog}>
              好的
            </button>
          ) : null}

          {dlg.status === 'error' ? (
            <>
              <button type="button" className="hgUpdBtn" onClick={dismissUpdateDialog}>
                关闭
              </button>
              <button
                type="button"
                className="hgUpdPrimary"
                onClick={() => {
                  if (dlg.info?.available) void startInstall()
                  else void checkForUpdate(true)
                }}
              >
                {dlg.info?.available ? '重新下载' : '重新检查'}
              </button>
            </>
          ) : null}

          {busy || dlg.status === 'checking' ? (
            <div className="hgUpdFootHint">请保持网络连接，不要强制退出应用</div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
