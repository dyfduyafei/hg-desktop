import { SideNav } from '../components/SideNav'
import { TopBar } from '../components/TopBar'
import { KeepAlive } from '../app/KeepAlive'
import type { Route } from '../app/router'
import { CatalogPage } from '../pages/CatalogPage'
import { MinePage } from '../pages/MinePage'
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
    case 'mine':
      return <MinePage />
    case 'settings':
      return <SettingsPage />
    default:
      return <CatalogPage group="home" title="HG Desktop" desc="从左侧选择一个页面" />
  }
}

export function AppShell({ route }: { route: Route }) {
  return (
    <div className={css.shell}>
      <SideNav />
      <div className={css.col}>
        <TopBar />
        <main className={css.viewport}>
          <KeepAlive group={route.group} renderGroup={renderGroup} />
        </main>
      </div>
    </div>
  )
}
