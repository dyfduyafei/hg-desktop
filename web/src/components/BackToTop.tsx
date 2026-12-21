import { useEffect, useState } from 'react'
import css from './BackToTop.module.css'

/** 滚动超过这个距离（px）才出现 */
const THRESHOLD = 420

/**
 * 找到当前可见、纵向可滚动且有滚动偏移的容器。
 * 每个页面用的是各自的 .scroll（KeepAlive 会缓存多份），
 * 所以不能写死某个 ref / window，按可见性和 scrollTop 现找。
 */
function pickScroller(): HTMLElement | null {
  const main = document.querySelector('main')
  if (!main) return null

  const candidates: HTMLElement[] = []
  const pushIfScrollable = (el: Element | null) => {
    if (!(el instanceof HTMLElement)) return
    if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return
    const oy = getComputedStyle(el).overflowY
    if (oy !== 'auto' && oy !== 'scroll') return
    if (el.scrollHeight - el.clientHeight < 80) return
    candidates.push(el)
  }

  pushIfScrollable(main)
  main.querySelectorAll<HTMLElement>('*').forEach(pushIfScrollable)

  if (candidates.length === 0) return null
  // 嵌套滚动时取当前偏移最大的那个（通常就是页面主滚动区）
  return candidates.reduce((a, b) => (b.scrollTop > a.scrollTop ? b : a))
}

export function BackToTop({ group }: { group: string }) {
  const [show, setShow] = useState(false)

  // 滚动监听用捕获阶段：scroll 不冒泡，但在 document 上能抓到内部容器
  useEffect(() => {
    let raf = 0
    const onScroll = (e: Event) => {
      const el = e.target
      if (!(el instanceof HTMLElement)) return
      if (el.scrollHeight - el.clientHeight < 80) return
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => setShow(el.scrollTop > THRESHOLD))
    }
    document.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('scroll', onScroll, true)
      cancelAnimationFrame(raf)
    }
  }, [])

  // 切页 / KeepAlive 恢复缓存页后，按新容器的位置决定是否显示
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const el = pickScroller()
      setShow(Boolean(el) && (el?.scrollTop ?? 0) > THRESHOLD)
    }, 320)
    return () => window.clearTimeout(timer)
  }, [group])

  const toTop = () => {
    const el = pickScroller()
    if (!el) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })
  }

  return (
    <button
      type="button"
      className={`${css.btn} ${show ? css.show : ''}`}
      aria-label="回到顶部"
      aria-hidden={!show}
      tabIndex={show ? 0 : -1}
      onClick={toTop}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
        <path
          d="M6 15l6-6 6 6"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  )
}
