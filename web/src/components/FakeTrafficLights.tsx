import css from './FakeTrafficLights.module.css'

/**
 * 仅浏览器预览用：在左上角画一组“假红绿灯”，模拟 Tauri 窗口在 Overlay 标题栏下
 * 由系统绘制的三个窗口按钮（真机是系统画的，DOM 里不存在）。
 * 真机里由系统绘制 x=20/y=28（16×16，圆心 y=26），这里按同样的几何摆放，
 * 方便在 5274 预览里直接对比顶栏其它元素有没有和灯对齐。
 */
export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export function FakeTrafficLights() {
  if (isTauri) return null
  return (
    <div className={css.lights} aria-hidden="true">
      <span className={css.close} />
      <span className={css.min} />
      <span className={css.zoom} />
    </div>
  )
}
