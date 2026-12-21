import { create } from 'zustand'

/**
 * 下载配置：与旧工程一致，存在本机 localStorage，提交任务时随 /api/dl/start 传给内核。
 * 目录支持 ~ 开头，由内核展开；cover/info 分别对应 poster.jpg 与 tvshow.nfo。
 */
const KEY = 'hg-dl-cfg'

export type DlCfg = {
  dir: string
  /** '' 表示交给内核按默认清晰度兜底 */
  quality: string
  decrypt: boolean
  cover: boolean
  info: boolean
  /** 右下角下载进度浮窗 */
  floatProgress: boolean
  /** 下载完成卡片提醒 */
  notifyDone: boolean
  /** 完成时的两声提示音（可只响不弹） */
  notifySound: boolean
  /** 整部任务全部成功后自动合并为一个文件 */
  mergeAfter: boolean
  /** 合并校验通过后把原分集移到系统废纸篓 */
  trashSources: boolean
}

export const DEFAULT_DL_CFG: DlCfg = {
  dir: '~/Downloads/红果短剧',
  quality: '720p',
  decrypt: true,
  cover: true,
  info: true,
  floatProgress: true,
  notifyDone: true,
  notifySound: false,
  mergeAfter: false,
  trashSources: true,
}

function load(): DlCfg {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (raw && typeof raw === 'object') {
      const merged = { ...DEFAULT_DL_CFG, ...raw }
      // 旧版本默认存的是空串（交给内核兜底），设置分段需要明确选中项，统一归一到 720p。
      if (!merged.quality) merged.quality = '720p'
      return merged
    }
  } catch {
    /* 配置损坏时退回默认 */
  }
  return { ...DEFAULT_DL_CFG }
}

type DlState = DlCfg & {
  set: (patch: Partial<DlCfg>) => void
}

export const useDlCfg = create<DlState>((set, get) => ({
  ...load(),
  set: (patch) => {
    const next = { ...get(), ...patch }
    const {
      dir,
      quality,
      decrypt,
      cover,
      info,
      floatProgress,
      notifyDone,
      notifySound,
      mergeAfter,
      trashSources,
    } = next
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({
          dir,
          quality,
          decrypt,
          cover,
          info,
          floatProgress,
          notifyDone,
          notifySound,
          mergeAfter,
          trashSources,
        }),
      )
    } catch {
      /* 隐私模式等场景写不进也不影响本次会话 */
    }
    set(patch)
  },
}))
