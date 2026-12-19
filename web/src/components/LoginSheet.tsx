import { useCallback, useEffect, useRef, useState } from 'react'
import { accountApi } from '../api'
import { useAccount } from '../app/accountStore'
import { Icon } from './Icon'
import css from './LoginSheet.module.css'

type Phase = 'loading' | 'wait' | 'scan' | 'confirm' | 'dead' | 'error'

const HINT: Record<Phase, string> = {
  loading: '正在取二维码…',
  wait: '打开红果 / 抖音 App，扫码登录',
  scan: '扫到了，请在手机上确认',
  confirm: '正在登录…',
  dead: '二维码过期了，点一下换新的',
  error: '二维码没拿到，稍后再试',
}

/**
 * 登录弹窗：扫码为主（上游手机号验证码接口长期不稳，先不摆出来）。
 * 二维码是内核返回的 data:image/png，直接当图片渲染；每 2 秒问一次扫码状态。
 */
export function LoginSheet() {
  const open = useAccount((s) => s.loginOpen)
  const closeLogin = useAccount((s) => s.closeLogin)
  const refresh = useAccount((s) => s.refresh)

  const [phase, setPhase] = useState<Phase>('loading')
  const [qr, setQr] = useState('')
  const [token, setToken] = useState('')
  const timer = useRef<number | null>(null)

  const loadQR = useCallback(async () => {
    setPhase('loading')
    try {
      const r = await accountApi.qrCode()
      if (!r.ok || !r.qr || !r.token) {
        setPhase('error')
        return
      }
      setQr(r.qr)
      setToken(r.token)
      setPhase('wait')
    } catch {
      setPhase('error')
    }
  }, [])

  // 打开时取码
  useEffect(() => {
    if (!open) return
    void loadQR()
    return () => {
      if (timer.current) window.clearTimeout(timer.current)
      timer.current = null
    }
  }, [open, loadQR])

  // 轮询扫码状态
  useEffect(() => {
    if (!open || !token || phase === 'confirm' || phase === 'dead' || phase === 'error') return
    let alive = true
    const tick = async () => {
      try {
        const r = await accountApi.qrCheck(token)
        if (!alive) return
        if (r.logged_in) {
          setPhase('confirm')
          await refresh()
          closeLogin()
          return
        }
        if (r.status === '2' || r.status === 'scan') setPhase('scan')
        else if (r.status === '3' || r.status === 'confirm') setPhase('confirm')
        else if (r.status === '4' || r.status === 'expired' || r.status === 'dead') {
          setPhase('dead')
          return
        } else if (r.qr && r.token) {
          setQr(r.qr)
          setToken(r.token)
        }
      } catch {
        /* 网络抖一下继续轮询 */
      }
      if (alive) timer.current = window.setTimeout(tick, 2000)
    }
    void tick()
    return () => {
      alive = false
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [open, token, phase, refresh, closeLogin])

  // Esc 关闭
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeLogin()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, closeLogin])

  if (!open) return null

  return (
    <div className={css.mask} onMouseDown={closeLogin}>
      <div className={css.sheet} onMouseDown={(e) => e.stopPropagation()}>
        <div className={css.head}>
          <h2 className={css.title}>登录红果</h2>
          <button className={css.x} onClick={closeLogin} aria-label="关闭">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        <div className={css.qrBox} data-phase={phase}>
          {qr && phase !== 'error' ? (
            <img className={css.qr} src={qr} alt="登录二维码" draggable={false} />
          ) : (
            <div className={css.qrEmpty}>
              <Icon name="user" size={30} />
            </div>
          )}
          {(phase === 'dead' || phase === 'error') && qr && (
            <button className={css.refresh} onClick={() => void loadQR()}>
              点一下换一张
            </button>
          )}
        </div>

        <p className={css.hint}>{HINT[phase]}</p>
        <p className={css.foot}>扫码后历史、收藏、预约会直接同步到这本机</p>
      </div>
    </div>
  )
}
