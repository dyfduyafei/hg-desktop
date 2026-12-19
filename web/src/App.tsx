import { useEffect, useState } from 'react'
import { useRoute, navigate } from './app/router'
import { silentCheck, shouldNotify, markNotified } from './app/update'
import { AppShell } from './layouts/AppShell'
import { PlayPage } from './pages/PlayPage'

export default function App() {
  const route = useRoute()
  // 有新版本时只在底部提示一次，点一下去设置页自己决定装不装
  const [newVer, setNewVer] = useState<string | null>(null)

  useEffect(() => {
    void silentCheck().then((info) => {
      if (info?.available && info.version && shouldNotify(info.version)) {
        setNewVer(info.version)
        markNotified(info.version)
      }
    })
  }, [])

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

  return (
    <>
      <AppShell route={route} />
      {newVer && (
        <button
          className="updToast"
          onClick={() => {
            setNewVer(null)
            navigate('/settings')
          }}
        >
          发现新版本 <b>{newVer}</b> · 去设置更新
        </button>
      )}
    </>
  )
}
