import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { loadGuides } from './app/playback'
import './styles/tokens.css'
import './styles/global.css'

// 开发选项：首屏就恢复「显示参考线」，不必等进入播放页
if (loadGuides()) document.documentElement.dataset.hgGuides = '1'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
