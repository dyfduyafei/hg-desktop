import { useEffect, useState } from 'react'
import { useRoute, navigate } from './app/router'
import { silentCheck, shouldNotify, markNotified } from './app/update'
import { AppShell } from './layouts/AppShell'
import { PlayPage } from './pages/PlayPage'

export default function App() {
  const route = useRoute()
  // 有新版本时只在底部提示一次，点一下去设置页自己决定装不装
  const [newVer, setNewVer] = useState<string | null>(null)

  // 照旧工程：启动 5 秒后静默查一次，查到新版本只在右下角弹一条提示，同一个版本只提示一次
  useEffect(() => {
    const t = window.setTimeout(() => {
      void silentCheck().then((info) => {
        if (info?.available && info.version && shouldNotify(info.version)) {
          setNewVer(info.version)
          markNotified(info.version)
        }
      })
    }, 5000)
    return () => window.clearTimeout(t)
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
        <div className="updToast" role="status">
          <span className="updToastDot" />
          <div className="updToastText">
            <b>发现新版本 v{newVer}</b>
            <span>去设置里看看更新日志</span>
          </div>
          <button
            className="updToastGo"
            onClick={() => {
              setNewVer(null)
              navigate('/settings')
            }}
          >
            查看
          </button>
          <button className="updToastX" onClick={() => setNewVer(null)} aria-label="关闭提示">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden>
              <path
                d="M6.6 6.6 17.4 17.4M17.4 6.6 6.6 17.4"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      )}
    </>
  )
}
