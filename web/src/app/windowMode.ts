import { useSyncExternalStore } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import {
  availableMonitors,
  currentMonitor,
  getCurrentWindow,
  LogicalSize,
  PhysicalPosition,
  PhysicalSize,
} from '@tauri-apps/api/window'

/**
 * 播放页窗口模式：normal（常规大窗）/ compact（置顶迷你小窗）。
 * 「画面铺满」按视频比例收窗走 applyFitWindow，不改变 mode。
 *
 * PlayPage 根据小窗开关与铺满开关统一调用 applyWindowMode：
 * - Tauri 桌面端：负责系统窗口尺寸、位置、最小尺寸与置顶；
 * - 普通浏览器（开发预览）：不动窗口，只广播模式，由 CSS 收窄播放列。
 *
 * 不依赖窗口状态插件：第一次进入收窄态前保存 normal 矩形，全部退出后原样还原，
 * 因此临时尺寸不会被任何持久化插件当成用户默认尺寸。compact 的位置单独记忆。
 */

export const desktopRuntime = isTauri()

export type WindowMode = 'normal' | 'compact'

let mode: WindowMode = 'normal'
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((fn) => fn())
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

function getMode(): WindowMode {
  return mode
}

/** 沉浸窄窗（compact 小窗）：AppShell 据此隐藏桌面顶栏 / 侧栏 / 假红绿灯。 */
export function useImmersive(): boolean {
  return useSyncExternalStore(subscribe, () => getMode() !== 'normal', () => false)
}

/* 画面铺满：播放页手动开关。AppShell 也读它，开启时与小窗沉浸一样隐藏桌面 chrome。
   仅内存态、不持久化：每次进播放页回到默认视窗。 */
let frameFill = false
export function useFrameFill(): boolean {
  return useSyncExternalStore(subscribe, () => frameFill, () => false)
}
export function setFrameFill(v: boolean): void {
  if (frameFill === v) return
  frameFill = v
  emit()
}

export function useCompact(): boolean {
  return useSyncExternalStore(subscribe, () => getMode() === 'compact', () => false)
}

const COMPACT_POS_KEY = 'hg-desktop.compactPos'
const COMPACT_TOP_KEY = 'hg-desktop.compactAlwaysOnTop'
const MAIN_TOP_KEY = 'hg-desktop.mainAlwaysOnTop'

/** compact 迷你窗是否始终置顶，默认开启；仅桌面端系统窗口模式生效。 */
export function compactAlwaysOnTop(): boolean {
  try {
    return localStorage.getItem(COMPACT_TOP_KEY) !== '0'
  } catch {
    return true
  }
}

/* 主窗口全局置顶（图钉 / 设置开关），默认关。
 * 与 compact 独立偏好的关系：主置顶是总开关，开启后任何窗口模式都置顶；
 * 关闭时 compact 仍由「迷你窗置顶」决定，常规窗不置顶。 */
let mainTop = false
try {
  mainTop = localStorage.getItem(MAIN_TOP_KEY) === '1'
} catch {
  mainTop = false
}

export function mainAlwaysOnTop(): boolean {
  return mainTop
}

/** 订阅主置顶状态，供标题栏图钉与设置开关同步。 */
export function useMainAlwaysOnTop(): boolean {
  return useSyncExternalStore(subscribe, () => mainTop, () => false)
}

/** 某个窗口模式下最终应使用的置顶值。 */
function topForMode(m: WindowMode): boolean {
  if (mainTop) return true
  return m === 'compact' && compactAlwaysOnTop()
}

/** 设置主窗口置顶；立即作用于当前窗口（含 compact），并在后续模式切换中保持。 */
export function setMainAlwaysOnTop(v: boolean): void {
  mainTop = v
  try {
    localStorage.setItem(MAIN_TOP_KEY, v ? '1' : '0')
  } catch {
    /* ignore */
  }
  emit()
  if (desktopRuntime) {
    getCurrentWindow()
      .setAlwaysOnTop(topForMode(mode))
      .catch(() => {
        /* 权限不足时忽略 */
      })
  }
}

/** 设置 compact 置顶偏好；若当前正处于 compact，立即按「主置顶 || 迷你置顶」应用。 */
export function setCompactAlwaysOnTop(v: boolean): void {
  try {
    localStorage.setItem(COMPACT_TOP_KEY, v ? '1' : '0')
  } catch {
    /* ignore */
  }
  if (desktopRuntime && mode === 'compact') {
    getCurrentWindow()
      .setAlwaysOnTop(topForMode('compact'))
      .catch(() => {
        /* 权限不足时忽略 */
      })
  }
}

/** 摸鱼模式：设置整窗原生透明度（0~1）；非桌面端为空操作。 */
export async function setWindowAlpha(alpha: number): Promise<void> {
  if (!desktopRuntime) return
  const a = Math.max(0, Math.min(1, alpha))
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('set_window_alpha', { alpha: a })
  } catch {
    /* 旧内核 / 权限不足时忽略 */
  }
}

/** 直接设置系统窗口置顶（摸鱼隐身期间强制置顶，保证鼠标能“移回来”）。 */
export function setNativeAlwaysOnTop(v: boolean): void {
  if (!desktopRuntime) return
  getCurrentWindow()
    .setAlwaysOnTop(v)
    .catch(() => {})
}

/** 按当前窗口模式与用户偏好重新应用置顶（退出摸鱼后恢复原状态）。 */
export function refreshAlwaysOnTop(): void {
  if (!desktopRuntime) return
  getCurrentWindow()
    .setAlwaysOnTop(topForMode(mode))
    .catch(() => {})
}

interface Point {
  x: number
  y: number
}

function loadCompactPos(): Point | null {
  try {
    const raw = localStorage.getItem(COMPACT_POS_KEY)
    if (!raw) return null
    const p = JSON.parse(raw) as Partial<Point>
    if (typeof p.x === 'number' && typeof p.y === 'number') return { x: p.x, y: p.y }
    return null
  } catch {
    return null
  }
}

function saveCompactPos(p: Point): void {
  try {
    localStorage.setItem(COMPACT_POS_KEY, JSON.stringify({ x: Math.round(p.x), y: Math.round(p.y) }))
  } catch {
    /* 忽略 */
  }
}

/** 原生 IPC 调用；浏览器预览下 __TAURI_INTERNALS__ 不存在，静默跳过。
 *  标题栏拖窗统一走 drag_begin / drag_move / drag_end 三命令：不用 Tauri 的
 *  startDragging()/data-tauri-drag-region，异步 IPC 到 AppKit 时 mouseDown 已派发完，
 *  会报 "Window move completed without beginning"（见 src-tauri/src/main.rs 头部注释）。 */
export function titlebarInvoke(cmd: string, args?: unknown): void {
  const internals = (
    window as unknown as {
      __TAURI_INTERNALS__?: { invoke: (c: string, a?: unknown) => Promise<unknown> }
    }
  ).__TAURI_INTERNALS__
  if (!internals) return
  internals.invoke(cmd, args).catch(() => {})
}

/** 标题栏空白区判定：控件自己处理交互，不参与拖窗与双击缩放。 */
export function isDragInteractive(target: EventTarget | null): boolean {
  return !!(target as HTMLElement | null)?.closest?.(
    'button, input, textarea, select, a, [role="button"], [role="option"], [role="listbox"], [contenteditable="true"]',
  )
}

interface SavedWindowRect {
  w: number
  h: number
  x: number
  y: number
}

let normalRect: SavedWindowRect | null = null
let seq = 0
let prevMode: WindowMode = 'normal'

/* 画面铺满态：原生等比约束 + 已收好的窗口矩形。
   fitActive 表示当前已是比例窗口，effect 重跑（切集等）不再重算尺寸，
   用户手动拖过的大小交给 AppKit 的 contentAspectRatio 保持；
   fitRect 用于「铺满 → 小窗 → 还原」时记住手动缩放后的窗口。 */
let fitRatio: number | null = null
let fitActive = false
let fitRect: SavedWindowRect | null = null

/** 给系统窗口设内容区宽高比；null 取消。浏览器预览与非 macOS 静默跳过。 */
function setWindowAspectRatio(ratio: number | null): void {
  if (!desktopRuntime) return
  titlebarInvoke('set_window_aspect_ratio', { ratio: ratio && ratio > 0 ? ratio : null })
}

const LAND_MIN_W = 960
const LAND_MIN_H = 640
const COMPACT_MIN_W = 220
const COMPACT_MIN_H = 150

export interface WindowModeRequest {
  compact: boolean
  /** 画面铺满：按视频比例收系统窗口，但不改变 UI 模式。 */
  fit?: boolean
  /** 视频真实宽高比（width / height），用于 compact / fit 按内容比例计算尺寸。 */
  ratio?: number | null
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

/** 判断点是否落在某个显示器物理矩形内（含少量容差）。 */
function pointInMonitor(p: Point, m: { position: Point; size: { width: number; height: number } }, pad = 8): boolean {
  return (
    p.x >= m.position.x - pad &&
    p.y >= m.position.y - pad &&
    p.x <= m.position.x + m.size.width + pad &&
    p.y <= m.position.y + m.size.height + pad
  )
}

/** 画面铺满：把系统窗口收成视频比例，消除 object-fit:contain 留下的上下/左右黑边。
    只动窗口尺寸，不改 mode（useImmersive 仍为 false），所以播放页控件全部照旧。
    横屏片保持宽度收高度；竖屏片保持高度收宽度、水平居中，宽高沿用原窄窗的合理区间。 */
async function applyFitWindow(
  win: ReturnType<typeof getCurrentWindow>,
  id: number,
  ratio: number,
  /** 从 compact 小窗返回时传入首次保存的常规矩形，保证重算出的铺满窗口与进入小窗前一致 */
  base?: SavedWindowRect | null,
): Promise<void> {
  try {
    // 首次进入前记住常规矩形，退出铺满时由 normal 分支原样还原
    if (!normalRect) {
      const [size, pos] = await Promise.all([win.innerSize(), win.outerPosition()])
      if (id !== seq) return
      normalRect = { w: size.width, h: size.height, x: pos.x, y: pos.y }
    }
    const sf = await win.scaleFactor()
    const mon = await currentMonitor()
    if (id !== seq || !mon) return

    await win.setAlwaysOnTop(topForMode('normal'))
    // 必须先放宽常规下限，否则 minWidth 960 / minHeight 640 会挡住收窄
    await win.setMinSize(new LogicalSize(320, 240))
    if (id !== seq) return

    // 有 base 就不读当前窗口：从 compact 返回时当前是小窗尺寸/右下角位置，
    // 拿它当基准会把铺满窗口也算小、算偏。
    const cur = base ? { width: base.w, height: base.h } : await win.innerSize()
    const pos = base ? { x: base.x, y: base.y } : await win.outerPosition()
    if (id !== seq) return

    const topInset = Math.round(30 * sf)
    const bottomInset = Math.round(18 * sf)
    const sideInset = Math.round(24 * sf)
    const availH = mon.size.height - topInset - bottomInset
    const availW = mon.size.width - sideInset * 2
    let w: number
    let h: number
    let x = pos.x

    if (ratio >= 1) {
      // 横屏片：宽度不动，只把多余的上下高度收掉
      w = Math.min(cur.width, availW)
      h = Math.round(w / ratio)
      if (h > availH) {
        h = Math.round(availH)
        w = Math.round(h * ratio)
      }
    } else {
      // 竖屏片：高度不动，按真实比例收宽并居中
      h = Math.min(cur.height, availH)
      w = Math.round(h * ratio)
      const minW = Math.round(340 * sf)
      const maxW = Math.round(460 * sf)
      if (w > maxW) {
        w = maxW
        h = Math.round(w / ratio)
      }
      if (w < minW) {
        w = minW
        h = Math.round(w / ratio)
      }
      if (h > availH) {
        h = Math.round(availH)
        w = Math.round(h * ratio)
      }
      if (w > availW) {
        w = Math.round(availW)
        h = Math.round(w / ratio)
      }
      x = mon.position.x + Math.round((mon.size.width - w) / 2)
    }

    await win.setSize(new PhysicalSize(w, h))
    if (id !== seq) return
    await win.setPosition(new PhysicalPosition(x, pos.y))
  } catch (err) {
    console.warn('[windowMode] 画面铺满收窗失败：', err)
  }
}

export async function applyWindowMode(req: WindowModeRequest): Promise<void> {
  const next: WindowMode = req.compact ? 'compact' : 'normal'

  if (next !== mode) {
    mode = next
    emit()
  }
  if (!desktopRuntime) return

  const id = ++seq
  const win = getCurrentWindow()
  const leavingCompact = prevMode === 'compact' && next !== 'compact'

  try {
    // 离开小窗前记住用户拖到的位置（物理坐标）。
    if (leavingCompact) {
      try {
        const pos = await win.outerPosition()
        if (id === seq) saveCompactPos({ x: pos.x, y: pos.y })
      } catch {
        /* 忽略位置读取失败 */
      }
    }

    // 画面铺满：仅收系统窗口比例，UI 模式仍为 normal。
    // 原生 contentAspectRatio 让系统自己等比缩放手动拖动的窗口，画面始终铺满。
    if (next === 'normal' && req.fit && req.ratio && req.ratio > 0) {
      prevMode = next
      if (fitRatio !== req.ratio) {
        fitRatio = req.ratio
        setWindowAspectRatio(req.ratio)
      }
      // 已在铺满态（切集触发 effect 重跑等）：只更新比例约束，不重算尺寸，
      // 保留用户手动缩放结果；否则竖屏分支会把它压回默认 460 宽。
      if (fitActive && !leavingCompact) return
      // 铺满 → 小窗 → 还原：以进小窗前的那个铺满窗口为基准重算，
      // 尺寸和位置都回到进小窗之前，而不是从小窗尺寸继续收。
      await applyFitWindow(win, id, req.ratio, leavingCompact ? (fitRect ?? normalRect) : undefined)
      fitActive = true
      return
    }

    if (next === 'normal') {
      fitActive = false
      fitRect = null
      if (id === seq && fitRatio !== null) {
        fitRatio = null
        setWindowAspectRatio(null)
      }
      await win.setAlwaysOnTop(topForMode('normal'))
      await win.setMinSize(new LogicalSize(LAND_MIN_W, LAND_MIN_H))
      if (id !== seq) return
      if (normalRect) {
        const rect = normalRect
        normalRect = null
        await win.setSize(new PhysicalSize(rect.w, rect.h))
        if (id !== seq) return
        await win.setPosition(new PhysicalPosition(rect.x, rect.y))
      }
      prevMode = next
      return
    }

    // 第一次进入任一收窄态前保存常规矩形；模式间互切不覆盖。
    if (!normalRect) {
      const [size, pos] = await Promise.all([win.innerSize(), win.outerPosition()])
      normalRect = { w: size.width, h: size.height, x: pos.x, y: pos.y }
    }
    if (id !== seq) return

    // 铺满态临时进小窗：先记住手动缩放过的比例窗口，还原时按它重算
    if (fitActive) {
      try {
        const [fs, fp] = await Promise.all([win.innerSize(), win.outerPosition()])
        if (id === seq) fitRect = { w: fs.width, h: fs.height, x: fp.x, y: fp.y }
      } catch {
        /* 忽略位置读取失败，退回 normalRect 基准 */
      }
    }
    if (id === seq && fitRatio !== null) {
      fitRatio = null
      setWindowAspectRatio(null)
    }

    const sf = await win.scaleFactor()
    const mon = await currentMonitor()
    if (id !== seq || !mon) return

    const topInset = Math.round(30 * sf) // 避让 macOS 菜单栏
    const bottomInset = Math.round(18 * sf)
    const sideInset = Math.round(24 * sf)
    const availH = mon.size.height - topInset - bottomInset
    const availW = mon.size.width - sideInset * 2

    // compact：迷你窗，按视频比例给尺寸；置顶由主置顶/迷你置顶偏好共同决定。
    await win.setAlwaysOnTop(topForMode('compact'))
    await win.setMinSize(new LogicalSize(COMPACT_MIN_W, COMPACT_MIN_H))

    const ratio = req.ratio && req.ratio > 0 ? req.ratio : 16 / 9
    const maxH = availH * 0.72
    let w: number
    let h: number

    if (ratio >= 1) {
      w = clamp(Math.round(380 * sf), Math.round(300 * sf), Math.round(460 * sf))
      h = Math.round(w / ratio)
    } else {
      w = clamp(Math.round(252 * sf), Math.round(210 * sf), Math.round(320 * sf))
      h = Math.round(w / ratio)
    }

    if (h > maxH) {
      h = Math.round(maxH)
      w = Math.round(h * ratio)
    }
    if (w > availW) {
      w = availW
      h = Math.round(w / ratio)
    }

    await win.setSize(new PhysicalSize(w, h))
    if (id !== seq) return

    if (prevMode !== 'compact') {
      const savedPos = loadCompactPos()
      const monitors = await availableMonitors().catch(() => [mon])
      if (id !== seq) return

      const onSomeScreen =
        !!savedPos && monitors.some((m) => pointInMonitor(savedPos, m))
      const pos: Point = onSomeScreen && savedPos
        ? savedPos
        : {
            x: mon.position.x + mon.size.width - w - Math.round(24 * sf),
            y: mon.position.y + mon.size.height - h - Math.round(24 * sf),
          }
      await win.setPosition(new PhysicalPosition(pos.x, pos.y))
    }

    prevMode = next
  } catch (err) {
    // 权限不足/平台不支持时不影响播放；UI 仍按对应窄布局渲染。
    console.warn('[windowMode] 窗口模式切换失败：', err)
  }
}

