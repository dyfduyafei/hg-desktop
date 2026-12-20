import { useEffect, useMemo, useState } from 'react'
import type { Episode, SeriesDetail } from '../api'
import css from './PlaySidePanel.module.css'

type Tab = 'eps' | 'intro' | 'comments' | 'danmaku'

const GROUP_SIZE = 30

interface PlaySidePanelProps {
  title: string
  total: number
  eps: Episode[]
  idx: number
  detail: SeriesDetail | null
  onPick: (index: number) => void
  onClose: () => void
}

/**
 * 播放页右侧常驻面板：选集（分组 + 5 列网格）/ 简介 / 评论 / 弹幕。
 * 评论与弹幕内容在后续迭代接入，先保留 tab 结构与占位。
 */
export function PlaySidePanel({ title, total, eps, idx, detail, onPick, onClose }: PlaySidePanelProps) {
  const [tab, setTab] = useState<Tab>('eps')
  const [group, setGroup] = useState(0)

  const groups = useMemo(() => {
    const count = Math.ceil(eps.length / GROUP_SIZE)
    return Array.from({ length: count }, (_, g) => ({
      g,
      start: g * GROUP_SIZE + 1,
      end: Math.min((g + 1) * GROUP_SIZE, eps.length),
    }))
  }, [eps.length])

  // 外部切集（自动连播 / 上下集）时，把选集分组跟随到当前集
  useEffect(() => {
    setGroup(Math.floor(idx / GROUP_SIZE))
  }, [idx])

  const shown = useMemo(
    () => eps.slice(group * GROUP_SIZE, group * GROUP_SIZE + GROUP_SIZE),
    [eps, group],
  )

  const tabs: { key: Tab; label: string }[] = [
    { key: 'eps', label: '选集' },
    { key: 'intro', label: '简介' },
    { key: 'comments', label: '评论' },
    { key: 'danmaku', label: '弹幕' },
  ]

  return (
    <aside className={css.panel}>
      <div className={css.head}>
        <div className={css.titleRow}>
          <span className={css.title} title={title}>
            {title}
          </span>
          <button className={css.close} onClick={onClose} aria-label="关闭面板">
            <svg viewBox="0 0 24 24" width="18" height="18">
              <path
                d="M6 6l12 12M18 6L6 18"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
        <div className={css.sub}>{total > 0 ? `全 ${total} 集` : '选集加载中…'}</div>
      </div>

      <div className={css.tabs}>
        {tabs.map((t) => (
          <button
            key={t.key}
            className={`${css.tab} ${tab === t.key ? css.tabOn : ''}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className={css.body}>
        {tab === 'eps' && (
          <>
            {groups.length > 1 && (
              <div className={css.groups}>
                {groups.map((it) => (
                  <button
                    key={it.g}
                    className={`${css.pill} ${group === it.g ? css.pillOn : ''}`}
                    onClick={() => setGroup(it.g)}
                  >
                    {it.start}-{it.end}
                  </button>
                ))}
              </div>
            )}
            <div className={css.grid} data-eps-grid>
              {shown.map((e, i) => {
                // 全局下标：分组偏移 + 组内位置
                const globalIndex = group * GROUP_SIZE + i
                const active = globalIndex === idx
                return (
                  <button
                    key={e.id}
                    data-current={active}
                    className={`${css.ep} ${active ? css.epOn : ''}`}
                    onClick={() => onPick(globalIndex)}
                    title={e.title || `第${e.number}集`}
                  >
                    {e.number}
                  </button>
                )
              })}
            </div>
          </>
        )}

        {tab === 'intro' && (
          <div className={css.intro}>
            {detail?.description?.trim() || '暂无简介。'}
          </div>
        )}

        {tab === 'comments' && (
          <div className={css.placeholder}>评论区即将接入</div>
        )}

        {tab === 'danmaku' && (
          <div className={css.placeholder}>弹幕面板即将接入</div>
        )}
      </div>
    </aside>
  )
}
