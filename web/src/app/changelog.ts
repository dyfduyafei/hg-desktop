/**
 * 应用内更新日志。
 *
 * 不依赖 GitHub Release 接口：安装包本身必须带日志，离线打开「更新日志」也能看。
 * 发版时在 RELEASE_CHANGELOG 中补对应版本；key 不带 v 前缀。
 */
export type ReleaseNote = {
  /** 分组标题，例如「新增」「修复」；不填则作为普通条目展示。 */
  title?: string
  items: string[]
}

const notes019: ReleaseNote[] = [
  {
    title: '推荐流',
    items: [
      '支持「推荐 / 真人剧 / 漫剧 / AI剧」分组，可在设置中调整顺序、显示与隐藏。',
      '封面密集页面补齐下拉与滚动分页加载，列表使用响应式瀑布流。',
      '新打开的播放页和推荐流支持默认静音起播，可在播放设置中关闭。',
    ],
  },
  {
    title: '窗口与导航',
    items: [
      '标题栏新增摸鱼模式按钮：一键淡出隐身并暂停播放，鼠标移回或按 Esc 恢复。',
      '标题栏新增窗口置顶按钮，也可在设置中控制主窗口置顶。',
      '导航栏内容支持排序、显示与隐藏配置。',
    ],
  },
  {
    title: '兼容性',
    items: [
      '修复 Intel 机型的 ffmpeg 路径探测，兼容 Apple Silicon 与 Intel 的 Homebrew 安装路径。',
      '同时提供 Apple Silicon（aarch64）与 Intel（x64）安装包。',
    ],
  },
]

const notes0110: ReleaseNote[] = [
  {
    title: '更新日志',
    items: [
      '修复应用内「查看更新日志」仍显示旧版示例内容的问题。',
      '更新日志改为随安装包内置，离线打开也能查看当前版本说明。',
    ],
  },
  ...notes019,
]

const notes0112: ReleaseNote[] = [
  {
    title: '刷剧流畅度',
    items: [
      '推荐流和切集增加分集、续播集与播放流预热，减少快速滑动后的等待时间。',
      '播放页切集时复用播放器实例，减少重新初始化解码器造成的黑屏和卡顿。',
    ],
  },
  {
    title: '界面与兼容',
    items: [
      '移除播放页右上角未接入功能的占位按钮。',
      '修复部分旧版 macOS 上窗口红绿灯垂直位置偏下、与标题栏内容不对齐的问题。',
    ],
  },
]

const notes0111: ReleaseNote[] = [
  {
    title: '内核启动',
    items: [
      '修复未安装 ffmpeg 的新机（含 Intel 机型）打开后提示“内核未就绪”的问题：在线浏览、推荐和流式播放不再被下载合并依赖阻断。',
      '内核启动日志写入应用数据目录，设置中新增「复制内核诊断」，遇到问题可一键复制架构、路径和错误日志。',
      '下载重封装与本地合并仍需要 ffmpeg；缺少时会在对应功能中给出明确提示。',
    ],
  },
  ...notes0110,
]

const notes0112Full: ReleaseNote[] = [...notes0112, ...notes0111]

export const RELEASE_CHANGELOG: Record<string, ReleaseNote[]> = {
  '1.0.0': [
    {
      title: '版本更新',
      items: [
        '版本号升级为 1.0.0；后续版本按 1.0.1、1.0.2 依次递增。',
      ],
    },
    ...notes0112Full,
  ],
  '0.1.12': notes0112Full,
  '0.1.11': notes0111,
  '0.1.10': notes0110,
  '0.1.9': notes019,
}

function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, '').split('+')[0]
}

export function getReleaseNotes(version: string): ReleaseNote[] | null {
  const v = normalizeVersion(version)
  if (RELEASE_CHANGELOG[v]) return RELEASE_CHANGELOG[v]

  // 兼容预发布号 / 构建号：0.1.11-rc.1 仍展示 0.1.11 日志。
  const base = v.split('-')[0]
  return RELEASE_CHANGELOG[base] ?? null
}
