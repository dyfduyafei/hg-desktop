import { useEffect } from 'react'
import { useRoute, navigate } from './app/router'
import { AppShell } from './layouts/AppShell'
import { PlayPage } from './pages/PlayPage'

export default function App() {
  const route = useRoute()

  // 默认落地页：我的-历史（后续接“启动页”设置）
  useEffect(() => {
    if (route.path === '/' || route.path === '') {
      navigate('/mine/history')
    }
  }, [route.path])

  // 播放页是独立全屏沉浸布局，不套侧栏/顶栏
  if (route.group === 'play') {
    return <PlayPage />
  }

  return <AppShell route={route} />
}
