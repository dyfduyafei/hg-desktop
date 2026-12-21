import { useEffect, useSyncExternalStore } from 'react'
import {
  desktopRuntime,
  refreshAlwaysOnTop,
  setNativeAlwaysOnTop,
  setWindowAlpha,
} from './windowMode'

/**
 * 摸鱼模式（迁移自旧版 hongguo-mac）：
 *
 * 开启后整窗淡到透明并暂停所有视频，同时强制置顶，让鼠标仍能“碰回”窗口；
 * 鼠标移入 / 窗口获焦时淡回画面并续播，移出 / 失焦后重新藏起并暂停。
 *
 * - 仅桌面 Tauri 壳有原生透明度，浏览器里不挂载控制逻辑（按钮也不显示）；
 * - 不持久化：刷新 / 重启后一定是关闭态，避免下次打开找不到窗口；
 * - Esc 可直接退出；退出时恢复透明度、置顶与进入前正在播放的视频。
 */

let moyu = false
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

export function isMoyu(): boolean {
  return moyu
}

export function useMoyu(): boolean {
  return useSyncExternalStore(subscribe, () => moyu, () => false)
}

export function setMoyu(v: boolean): void {
  if (moyu === v) return
  moyu = v
  emit()
}

export function toggleMoyu(): void {
  setMoyu(!moyu)
}

const allVideos = (): HTMLVideoElement[] =>
  Array.from(document.querySelectorAll('video')) as HTMLVideoElement[]

/** 在 AppShell 挂载一次；moyu 状态变化时编排透明度 / 播放 / 鼠标与焦点守卫。 */
export function useMoyuController(): void {
  const active = useMoyu()

  useEffect(() => {
    if (!active || !desktopRuntime) return

    let concealed = true
    let timer = 0
    // 进入摸鱼前正在播放的视频；显形 / 退出时只恢复这些，不强行拉起原本暂停的。
    const wasPlaying = new Set<HTMLVideoElement>()
    allVideos().forEach((v) => {
      if (!v.paused) wasPlaying.add(v)
    })

    const clearTimer = () => {
      if (timer) {
        window.clearTimeout(timer)
        timer = 0
      }
    }

    // 与旧版一致的两段过渡：先给一个中间 alpha 让 WKWebView 完成合成，再到目标值。
    const fadeIn = () => {
      clearTimer()
      void setWindowAlpha(0.62)
      timer = window.setTimeout(() => void setWindowAlpha(1), 32)
    }
    const fadeOut = () => {
      clearTimer()
      void setWindowAlpha(0.3)
      timer = window.setTimeout(() => void setWindowAlpha(0), 90)
    }

    const pauseAll = () => allVideos().forEach((v) => v.pause())
    const resumeWasPlaying = () => {
      wasPlaying.forEach((v) => {
        if (v.isConnected) void v.play().catch(() => undefined)
      })
    }

    // 进入即藏：暂停、淡出、置顶（置顶保证鼠标在原窗口区域能命中并移入显形）。
    concealed = true
    fadeOut()
    pauseAll()
    setNativeAlwaysOnTop(true)

    const reveal = () => {
      if (!concealed) return
      concealed = false
      fadeIn()
      resumeWasPlaying()
    }
    const conceal = () => {
      if (concealed) return
      concealed = true
      fadeOut()
      pauseAll()
    }

    // 隐身期间任何原因（自动连播等）拉起播放，立刻按回暂停。
    const onPlay = (e: Event) => {
      if (!concealed) return
      const el = e.target
      if (el instanceof HTMLVideoElement) el.pause()
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setMoyu(false)
      }
    }

    document.body.addEventListener('mouseenter', reveal)
    document.body.addEventListener('mousemove', reveal)
    document.body.addEventListener('mouseleave', conceal)
    window.addEventListener('blur', conceal)
    window.addEventListener('focus', reveal)
    document.addEventListener('play', onPlay, true)
    window.addEventListener('keydown', onKey, true)

    return () => {
      clearTimer()
      document.body.removeEventListener('mouseenter', reveal)
      document.body.removeEventListener('mousemove', reveal)
      document.body.removeEventListener('mouseleave', conceal)
      window.removeEventListener('blur', conceal)
      window.removeEventListener('focus', reveal)
      document.removeEventListener('play', onPlay, true)
      window.removeEventListener('keydown', onKey, true)

      void setWindowAlpha(1)
      refreshAlwaysOnTop()
      resumeWasPlaying()
    }
  }, [active])
}
