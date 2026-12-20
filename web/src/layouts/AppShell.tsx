import { SideNav } from '../components/SideNav'
import { useEffect } from 'react'
import { TopBar } from '../components/TopBar'
import { LoginSheet } from '../components/LoginSheet'
import { useAccount } from '../app/accountStore'
import { FakeTrafficLights } from '../components/FakeTrafficLights'
import { KeepAlive } from '../app/KeepAlive'
import type { Route } from '../app/router'
import { CatalogPage } from '../pages/CatalogPage'
import { FindPage } from '../pages/FindPage'
import { RankPage } from '../pages/RankPage'
import { NewPage } from '../pages/NewPage'
import { MinePage } from '../pages/MinePage'
import { SeriesPage } from '../pages/SeriesPage'
import { ActorPage } from '../pages/ActorPage'
import { SearchPage } from '../pages/SearchPage'
import { SettingsPage } from '../pages/SettingsPage'
import { PlayPage } from '../pages/PlayPage'
import css from './AppShell.module.css'

/** 按缓存分组渲染常驻页面。新增页面在这里登记即可。 */
function renderGroup(group: string) {
  switch (group) {
    case 'discover':
      return <CatalogPage group="discover" title="刷剧" desc="频道推荐流（第二阶段接数据）" />
    case 'find':
      return <FindPage />
    case 'rank':
      return <RankPage />
    case 'new':
      return <NewPage />
    case 'downloads':
      return <CatalogPage group="downloads" title="下载" desc="已下载与进行中的任务" />
    case 'series':
      return <SeriesPage />
    case 'actor':
      return <ActorPage />
    case 'search':
      return <SearchPage />
    case 'mine':
      return <MinePage />
    case 'settings':
      return <SettingsPage />
    default:
      return <CatalogPage group="home" title="HG Desktop" desc="从左侧边缘唤出导航" />
  }
}

export function AppShell({ route }: { route: Route }) {
  const refreshAccount = useAccount((s) => s.refresh)
  useEffect(() => {
    void refreshAccount()
  }, [refreshAccount])

  const isPlay = route.group === 'play'

  return (
    <div className={css.shell}>
      {/* 仅浏览器预览：补一组假红绿灯，方便对比顶栏对齐 */}
      <FakeTrafficLights />
      <LoginSheet />
      <TopBar />
      <div className={`${css.body} ${isPlay ? css.bodyPlay : ''}`}>
        <main className={css.viewport}>
          {isPlay ? (
            // 播放页不进 KeepAlive：切走即卸载，销毁 ArtPlayer 并落盘/同步进度
            <PlayPage />
          ) : (
            <KeepAlive group={route.group} renderGroup={renderGroup} />
          )}
        </main>
        {/* 悬浮导航：不占布局，盖在主内容上，左缘悬停滑出；播放态沉浸隐藏 */}
        <SideNav immersive={isPlay} />
      </div>
    </div>
  )
}
