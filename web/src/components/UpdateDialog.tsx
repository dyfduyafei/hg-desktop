import { useEffect } from 'react'
import { UpdateProgressRing } from './UpdateProgressRing'
import { getReleaseNotes } from '../app/changelog'
import { BUILD_VERSION } from '../app/update'
import {
  dismissUpdateDialog,
  formatBytes,
  formatEta,
  formatSpeed,
  restartDownloadedUpdate,
  retryUpdateAction,
  startBackgroundDownload,
  useUpdateDialog,
} from '../app/updateDialogStore'

function Notes({ version, remoteNotes }: { version?: string | null; remoteNotes?: string | null }) {
  // 内置分组日志优先（干净、离线可用），更新清单里的纯文本兜底，最后才是通用兜底文案
  const localNotes = version ? getReleaseNotes(version) : null
  if (localNotes?.length) {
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

  if (remoteNotes?.trim()) {
    return <div className="hgUpdNotes">{remoteNotes.trim()}</div>
  }

  return <div className="hgUpdNotes">本次更新包含稳定性与兼容性改进。</div>
}

export default function UpdateDialog() {
  const dlg = useUpdateDialog()

  const closable =
    dlg.status === 'available' ||
    dlg.status === 'downloading' ||
    dlg.status === 'ready' ||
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
  const ready = dlg.status === 'ready'
  const installing = dlg.status === 'installing'
  const restarting = dlg.status === 'restarting'
  const errorHint =
    dlg.retryAction === 'restart'
      ? '安装没有完成，已下载的更新包仍保留，可直接重试安装。'
      : dlg.retryAction === 'download' || dlg.retryAction === 'install'
        ? '请检查网络后重试；已下载的临时内容不会影响当前版本。'
        : '请检查网络或更新地址后重新检查。'
  const retryLabel =
    dlg.retryAction === 'download'
      ? '重新下载'
      : dlg.retryAction === 'restart'
        ? '重试安装'
        : dlg.retryAction === 'check'
          ? '重新检查'
          : '重新下载'

  const title = (() => {
    switch (dlg.status) {
      case 'checking':
        return '正在检查更新'
      case 'available':
        return `发现新版本 v${version ?? ''}`
      case 'downloading':
        return `正在下载 v${version ?? ''}`
      case 'ready':
        return '更新包已下载完成'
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
    if (dlg.demo && dlg.status === 'available') return '界面演示：不会真实下载或安装'
    if (dlg.demo && downloading) return '模拟后台下载进度，不会写入或安装任何文件'
    if (dlg.demo && ready) return '演示下载已完成；点击重启更新只会播放安装动画'
    if (dlg.demo && installing) return '模拟安装阶段，不会替换应用文件'
    if (dlg.demo && restarting) return '演示完成，弹窗将自动关闭'
    if (dlg.status === 'available') return `当前 v${BUILD_VERSION} · 点击更新后后台下载，完成后再重启`
    if (downloading) return '下载可在后台继续，完成后标题栏会出现重启入口'
    if (ready) return '更新包已校验完成；稍后重启不会重新下载，退出应用后需重新下载'
    if (installing) return '正在替换应用文件，完成后将自动重启'
    if (restarting) return '应用即将重新打开'
    if (dlg.status === 'latest') return `当前版本 v${BUILD_VERSION}`
    return ''
  })()

  return (
    <div
      className="hgUpdMask"
      role="presentation"
      onClick={() => {
        if (closable) dismissUpdateDialog()
      }}
    >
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

          {ready ? (
            <div className="hgUpdReadyBox">
              <span className="hgUpdReadyIcon" aria-hidden>
                <svg viewBox="0 0 24 24" fill="none">
                  <path
                    d="m5 12.5 4.2 4.2L19 7"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
              <div className="hgUpdReadyText">
                <b>下载完成，已通过校验</b>
                <span>
                  {progress?.total ? `${formatBytes(progress.total)} · ` : ''}
                  重启应用后完成安装
                </span>
              </div>
            </div>
          ) : null}

          {downloading ? (
            <div className="hgUpdCircleProgress">
              <UpdateProgressRing percent={percent} size={64} stroke={5}>
                <b>{percent}%</b>
              </UpdateProgressRing>
              <div className="hgUpdCircleInfo">
                <b>
                  {progress && progress.total > 0
                    ? `${formatBytes(progress.done)} / ${formatBytes(progress.total)}`
                    : formatBytes(progress?.done ?? 0)}
                </b>
                <span>{formatSpeed(dlg.speedBps) || '正在下载更新包…'}</span>
                <em>{formatEta(dlg.etaSec)}</em>
              </div>
            </div>
          ) : null}

          {installing || restarting ? (
            <div className="hgUpdProgressWrap">
              <div className="hgUpdBar">
                <div className="hgUpdFill hgUpdFillIndeterminate" style={{ width: '38%' }} />
              </div>

              <div className="hgUpdProgressMeta">
                <b>{installing ? '正在安装…' : '即将重启…'}</b>
              </div>

              <div className="hgUpdEta">
                {installing
                  ? '正在写入新版本，通常只需几秒'
                  : '请稍候，应用会自动重新打开'}
              </div>
            </div>
          ) : null}

          {dlg.status === 'latest' ? (
            <div className="hgUpdNotes">当前已经是最新版本，无需更新。</div>
          ) : null}

          {dlg.status === 'error' ? (
            <div className="hgUpdError">
              <div className="hgUpdErrorText">{dlg.error || '更新失败，请稍后重试。'}</div>
              <div className="hgUpdErrorHint">{errorHint}</div>
            </div>
          ) : null}
        </div>

        <div className="hgUpdFoot">
          {dlg.status === 'available' ? (
            <>
              <button type="button" className="hgUpdBtn" onClick={dismissUpdateDialog}>
                稍后再说
              </button>
              <button
                type="button"
                className="hgUpdPrimary"
                onClick={() => void startBackgroundDownload()}
              >
                立即更新
              </button>
            </>
          ) : null}

          {downloading ? (
            <>
              <div className="hgUpdFootHint">下载会在标题栏继续显示</div>
              <button type="button" className="hgUpdBtn" onClick={dismissUpdateDialog}>
                收起
              </button>
            </>
          ) : null}

          {ready ? (
            <>
              <button type="button" className="hgUpdBtn" onClick={dismissUpdateDialog}>
                稍后重启
              </button>
              <button
                type="button"
                className="hgUpdPrimary"
                onClick={() => void restartDownloadedUpdate()}
              >
                重启更新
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
                onClick={() => retryUpdateAction()}
              >
                {retryLabel}
              </button>
            </>
          ) : null}

          {installing || restarting || dlg.status === 'checking' ? (
            <div className="hgUpdFootHint">请保持网络连接，不要强制退出应用</div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
