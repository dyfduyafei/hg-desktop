import { useEffect } from 'react'
import { useRoute, navigate } from './app/router'
import { checkForUpdate } from './app/updateDialogStore'
import { triggerSync } from './api'
import { AppShell } from './layouts/AppShell'
import UpdateDialog from './components/UpdateDialog'

export default function App() {
  const route = useRoute()

  // 启动 1 秒后自动静默检查：只回写「关于」行和标题栏胶囊，不弹窗、不自动安装。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void checkForUpdate(false)
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [])

  // 窗口重新获焦时补拉一次云端改动；内核按类 60 秒节流，来回切窗口不会打爆接口
  useEffect(() => {
    const onFocus = () => triggerSync('all')
    const onVisible = () => {
      if (document.visibilityState === 'visible') triggerSync('all')
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  // 默认落地页：我的-历史（后续接“启动页”设置）
  useEffect(() => {
    if (route.path === '/' || route.path === '') {
      navigate('/mine/history')
    }
  }, [route.path])

  // 播放页同样套在 AppShell 中间内容区里（见 AppShell 对 play 分组的处理），
  // 不再作为脱离侧栏/顶栏的独立全屏路由。
  return (
    <>
      <AppShell route={route} />
      <UpdateDialog />
    </>
  )
}
