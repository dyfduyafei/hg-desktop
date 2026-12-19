import { PosterCard } from '../components/PosterCard'
import { Icon } from '../components/Icon'
import { MINE_TABS } from '../app/nav'
import { navigate, useRoute } from '../app/router'
import { useRefreshNonce } from '../app/navStore'
import css from './pages.module.css'

const FAKE = ['我的收藏剧一', '历史观看剧二', '预约新剧三', '点赞过的剧四', '追剧更新五', '看完的剧六']

/** 我的页：账号区 + 吸顶 tab + 网格。整个分组常驻，切 tab 不重建。 */
export function MinePage() {
  const route = useRoute()
  const tab = route.segments[1] ?? 'history'
  useRefreshNonce('mine') // 点“我的/历史”导航时的刷新信号，接数据后在此重载

  return (
    <div className={css.page}>
      <div className="scroll-area" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <div className={css.mineSticky}>
          <div className={css.profile}>
            <span className={css.avatarLg}>
              <Icon name="user" size={32} />
            </span>
            <div>
              <div className={css.name}>未登录</div>
              <div className={css.profileSub}>登录后同步历史、收藏与追剧进度</div>
            </div>
          </div>

          <div className={css.tabs}>
            {MINE_TABS.map((t) => (
              <button
                key={t.key}
                className={`${css.tab} ${tab === t.key ? css.tabOn : ''}`}
                onClick={() => navigate(`/mine/${t.key}`)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className={css.mineBody}>
          <div className={css.grid}>
            {FAKE.map((t, i) => (
              <PosterCard
                key={t}
                title={t}
                subtitle={tab === 'history' ? '看到第 12 集' : '骨架占位'}
                hue={(i * 47 + 200) % 360}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
