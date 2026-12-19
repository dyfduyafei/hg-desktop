# HG Desktop（重做版 · v0.2）

红果短剧 macOS 客户端的干净重写。旧版（v0.1.4，单文件万行 React + 大量互相覆盖的 CSS）已整体存档，本仓库从零搭架子。

## 技术栈

- **外壳**：Tauri 2（macOS Overlay 标题栏，红绿灯用系统默认位置）
- **前端**：React 18 + TypeScript + Vite
- **状态**：Zustand（导航刷新信号；后续登录/播放器/设置继续用它）
- **样式**：CSS Modules + 全局设计变量（`src/styles/tokens.css`），不再靠文件末尾堆 `!important`
- **播放**：第二阶段接 ArtPlayer，HUD 与视频/弹幕分层
- **内核**：第二阶段以 sidecar 接回旧版 Go 内核（登录、签名、播放地址、解密、下载）

## 目录

```
web/src/
  app/          路由、导航配置、KeepAlive 页面缓存、导航刷新 store
  layouts/      AppShell：侧栏 + 顶栏 + 内容视口
  components/   SideNav / TopBar / PosterCard / Icon
  pages/        刷剧/筛选/排行/新剧/下载/我的/设置/播放（当前为静态骨架）
  styles/       tokens.css（唯一几何/颜色来源）、global.css
src-tauri/      最小 Tauri 工程（窗口、图标、identifier 与旧版一致）
```

## 已确定的布局规则（避免重蹈旧版）

- 左侧导航独立成列，顶部 `--chrome-h` 是红绿灯安全带，导航项不与红绿灯重叠。
- 顶栏在正常文档流中占位（高 `--topbar-h`），内容区紧贴其下；所有页面同一起始线。
- 我的页吸顶块 `position: sticky; top: 0`，贴在顶栏下沿，无需负 margin / 大 padding hack。
- 页面经 KeepAlive 常驻：切走 `display:none`，不卸载、不重新请求、不播入场动画；
  重复点击当前导航时通过 `navStore.bump(group)` 发刷新信号，页面自行重载。
- 播放页分三层：视频层 / 弹幕层 / HUD 层。HUD `inset:0` 相对**窗口**定位，
  左下剧名与右下按钮贴窗口四角，不跟随竖屏视频画面缩到中间。
- 剧集卡 hover 只缩放封面；下方剧名/信息不变色、不位移、无白底。

## 开发

```bash
# 仅前端（浏览器看布局，端口 5274）
npm --prefix web install
npm run dev:web

# 桌面开发（首次会编译 Rust，较慢）
npm install
npm run tauri dev

# 打包（出 .app/.dmg；打包前需确认）
npm run build
```

## 第二阶段 TODO

- [ ] 接 Go 内核 sidecar 与本地 HTTP 接口
- [ ] 接入真实列表/搜索/详情/登录（TanStack Query 管理服务端缓存）
- [ ] ArtPlayer + 进度条时间、弹幕、HUD 数据绑定
- [ ] 下载、我的页各 tab、设置项持久化
- [ ] 自动更新与发布脚本
