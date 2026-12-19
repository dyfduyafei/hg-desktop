import { SideNav } from '../components/SideNav'
import { useEffect } from 'react'
import { TopBar } from '../components/TopBar'
import { LoginSheet } from '../components/LoginSheet'
import { useAccount } from '../app/accountStore'
import { FakeTrafficLights } from '../components/FakeTrafficLights'
import { KeepAlive } from '../app/KeepAlive'
import type { Route } from '../app/router'
import { CatalogPage } from '../pages/CatalogPage'
import { MinePage } from '../pages/MinePage'
import { SeriesPage } from '../pages/SeriesPage'
import { SearchPage } from '../pages/SearchPage'
import { SettingsPage } from '../pages/SettingsPage'
import css from './AppShell.module.css'

/** 按缓存分组渲染常驻页面。新增页面在这里登记即可。 */
function renderGroup(group: string) {
  switch (group) {
    case 'discover':
      return <CatalogPage group="discover" title="刷剧" desc="频道推荐流（第二阶段接数据）" />
    case 'find':
      return (
        <CatalogPage
          group="find"
          title="筛选"
          chips={['全部性别', '男生', '女生', '题材', '年份', '排序']}
        />
      )
    case 'rank':
      return (
        <CatalogPage
          group="rank"
          title="排行榜"
          chips={['推荐榜', '热播榜', '新剧榜', '收藏榜']}
        />
      )
    case 'new':
      return (
        <CatalogPage
          group="new"
          title="新剧推荐"
          chips={['全部性别', '男生', '女生']}
        />
      )
    case 'downloads':
      return <CatalogPage group="downloads" title="下载" desc="已下载与进行中的任务" />
    case 'series':
      return <SeriesPage />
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

  return (
    <div className={css.shell}>
      {/* 仅浏览器预览：补一组假红绿灯，方便对比顶栏对齐 */}
      <FakeTrafficLights />
      <LoginSheet />
      <TopBar />
      <div className={css.body}>
        <main className={css.viewport}>
          <KeepAlive group={route.group} renderGroup={renderGroup} />
        </main>
        {/* 悬浮导航：不占布局，盖在主内容上，左缘悬停滑出 */}
        <SideNav />
      </div>
    </div>
  )
}
