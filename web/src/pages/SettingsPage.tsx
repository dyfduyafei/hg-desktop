import { useState } from 'react'
import { useRefreshNonce } from '../app/navStore'
import { useTheme } from '../app/themeStore'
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

/** 设置页骨架：分组 + 开关。真实设置项第二阶段接入。 */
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

          <div className={css.groupTitle}>关于</div>
          <div className={css.group}>
            <Row title="HG Desktop" sub="版本 0.2.0 · 重做版骨架" control={<span className={css.rowSub}>检查更新</span>} />
          </div>
        </div>
      </div>
    </div>
  )
}
