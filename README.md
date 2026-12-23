# HG Desktop

红果短剧的 macOS 桌面客户端。在 Mac 上刷剧、看弹幕和评论、下载分集、管理收藏与观看历史。

> 非官方客户端，与红果短剧官方无关；需要用自己的账号扫码登录。仅供个人学习和使用。

## 它能做什么

- **刷剧**：推荐流支持「推荐 / 真人剧 / 漫剧 / AI 剧」分组（顺序与显隐可在设置里配），另有发现、排行、新剧、筛选和搜索。
- **播放**：ArtPlayer 内核，选集抽屉、上下集、倍速、清晰度、弹幕开关、评论与回复、热评标签；支持画面铺满（按视频比例收窗、去黑边）、沉浸小窗、摸鱼模式（一键淡出并暂停）、窗口置顶、标题栏常驻返回。
- **我的**：扫码登录后同步收藏、预约、点赞、历史、追剧；本地操作先落本机再推云端，失败进队列按退避重试，界面能看到推送失败原因。
- **下载**：分集批量下载、分组/全剧全选、重封装与本地合并。
- **设置**：明暗主题、导航排序显隐、缓存上限、推荐流分组、在线更新与内置更新日志。
- **在线更新**：GitHub Release + Tauri updater 签名包，应用内检查、下载、重启安装。

## 界面

![播放页：沉浸播放、搜索下拉、右侧互动列](docs/shots/01-player.jpg)

![剧集详情：分组选集与相关推荐](docs/shots/02-series.jpg)

![播放页：弹幕、评论与回复抽屉](docs/shots/03-comments.jpg)

![排行榜：推荐榜与热度榜](docs/shots/04-ranking.jpg)

## 安装

从 [Releases](https://github.com/dyfduyafei/hg-desktop/releases) 下载对应架构的安装包：

- Apple Silicon（M 系列）→ `aarch64`
- Intel → `x64`

本地构建未做 Apple 公证，首次打开若被系统拦截，右键应用选「打开」，或在「系统设置 → 隐私与安全性」中允许。在线浏览和流式播放不依赖 ffmpeg；**下载为 MP4、分片重封装和本地合并需要本机安装 ffmpeg**。

## 账号、数据与已知边界

账号 Cookie、同步快照（`sync.json`）、评论弹幕本地池、下载任务、设置都存在本机应用数据目录，不上传第三方服务。

- 收藏 / 取消收藏、取消预约会推回官方；云端改动由定时拉取合回本地，本地操作有未推成功队列保护，不会被拉回来。
- **点赞、评论、弹幕的官方写接口尚未打通**，发出的内容仅本机可见，重装或换机不保留；播放进度目前也只记本机。
- 本地同步快照默认只保留各分类的首屏数据（收藏为全量），历史 / 点赞 / 预约的老条目不一定进快照。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 外壳 | Tauri 2 + Rust（macOS Overlay 标题栏、自定义窗口拖拽、updater） |
| 前端 | React 18 + TypeScript + Vite，Zustand，CSS Modules + 全局设计变量 |
| 播放 | ArtPlayer |
| 内核 | Go 编写的本地 HTTP 服务，以 sidecar 随 app 分发（登录签名、播放地址、弹幕评论、下载、账号同步） |
| 发布 | GitHub Actions，按 tag 出包并生成 `latest.json` 更新清单 |

## 目录

```
web/src/
  app/          路由、导航与设置配置、账号/播放进度/同步状态等本地逻辑
  layouts/      AppShell：顶栏 + 侧栏 + 内容视口
  components/   TopBar / SideNav / PosterCard / InfiniteLoader / 更新弹窗等
  pages/        推荐流、发现、排行、筛选、搜索、我的、详情、播放、下载、设置
src-tauri/      Tauri 工程：窗口、图标、sidecar 配置、Rust 侧窗口控制
  binaries/     预编译 Go 内核（aarch64 / x86_64 双架构）
.github/        Release 工作流
```

## 本地开发

```bash
# 仅前端（浏览器看布局，端口 5274，/api 反代到 127.0.0.1:8791）
npm --prefix web install
npm run dev:web

# 桌面开发（首次会编译 Rust）
npm install
npm run dev

# 打包 .app（本地构建，不发布）
npm run build
```

Go 内核以预编译 sidecar 形式随仓库提供；改动内核源码后需自行编译并放回 `src-tauri/binaries/`，文件名要带架构后缀。

## 发版

`npm run build` 产出 `src-tauri/target/release/bundle/macos/HG Desktop.app` 与 updater 归档。推送 `v*` tag 会触发 `.github/workflows/release.yml`：CI 装依赖、校验 sidecar、签名打包、生成 `latest.json` 并创建 Release。签名私钥与口令放在仓库 Secrets。

## 免责声明

本项目是个人作品，非红果短剧官方客户端，不提供任何账号、内容或技术支持。请遵守相关服务的使用条款，自行承担使用风险。
