import { useEffect } from 'react'
import { useRoute, navigate } from './app/router'
import { checkForUpdate } from './app/updateDialogStore'
import { AppShell } from './layouts/AppShell'
import UpdateDialog from './components/UpdateDialog'

export default function App() {
  const route = useRoute()

  // 启动 5 秒后静默检查；同一版本只自动弹窗一次，手动检查不受此限制。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void checkForUpdate(false)
    }, 5000)
    return () => window.clearTimeout(timer)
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
