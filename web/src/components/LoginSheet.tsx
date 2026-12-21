import { useCallback, useEffect, useRef, useState } from 'react'
import { accountApi } from '../api'
import { useAccount } from '../app/accountStore'
import css from './LoginSheet.module.css'

type Phase = 'loading' | 'wait' | 'scan' | 'confirming' | 'confirm' | 'dead' | 'error'

const HINT: Record<Phase, string> = {
  loading: '正在取二维码…',
  wait: '打开红果 / 抖音 App，用「扫一扫」扫这张码',
  scan: '已扫描，请在手机上确认登录',
  confirming: '手机已确认，正在完成登录…',
  confirm: '登录成功',
  dead: '二维码已过期，点一下换新的',
  error: '二维码没取到，点一下重试',
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

/**
 * 二维码画到 canvas 上：自动裁掉图片自带的大片白边，只留一点安静区，
 * 再按设备像素比放大绘制、关掉插值，手机上更好扫。
 */
function QRCanvas({ src, size = 208 }: { src: string; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!ref.current || !src) return
    const im = new Image()
    im.crossOrigin = 'anonymous'
    im.onload = () => {
      const cv = ref.current
      if (!cv) return
      const w = im.naturalWidth
      const h = im.naturalHeight
      let box = { x: 0, y: 0, w, h }
      try {
        const probe = document.createElement('canvas')
        probe.width = w
        probe.height = h
        const pg = probe.getContext('2d', { willReadFrequently: true })!
        pg.drawImage(im, 0, 0)
        const d = pg.getImageData(0, 0, w, h).data
        let minX = w
        let minY = h
        let maxX = -1
        let maxY = -1
        for (let y = 0; y < h; y += 1) {
          for (let x = 0; x < w; x += 1) {
            const i = (y * w + x) * 4
            if (d[i + 3] > 16 && (d[i] + d[i + 1] + d[i + 2]) / 3 < 200) {
              if (x < minX) minX = x
              if (y < minY) minY = y
              if (x > maxX) maxX = x
              if (y > maxY) maxY = y
            }
          }
        }
        if (maxX > minX && maxY > minY) {
          const pad = Math.max(1, Math.round(Math.max(maxX - minX, maxY - minY) * 0.02))
          box = {
            x: Math.max(0, minX - pad),
            y: Math.max(0, minY - pad),
            w: Math.min(w, maxX - minX + pad * 2),
            h: Math.min(h, maxY - minY + pad * 2),
          }
        }
      } catch {
        /* 取不到像素就按原图整张画 */
      }
      const dpr = Math.min(3, window.devicePixelRatio || 1)
      const px = Math.round(size * dpr)
      cv.width = px
      cv.height = px
      cv.style.width = `${size}px`
      cv.style.height = `${size}px`
      const ctx = cv.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, px, px)
      const side = Math.max(box.w, box.h)
      const sx = box.x + box.w / 2 - side / 2
      const sy = box.y + box.h / 2 - side / 2
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(im, sx, sy, side, side, 0, 0, px, px)
    }
    im.src = src
  }, [src, size])
  return <canvas ref={ref} className={css.qrCanvas} />
}

/**
 * 登录弹窗：扫码登录，逻辑沿用旧工程 login.tsx。
 * 点二维码即可换一张；上游说换码时直接用后端给的新码；判过期前先核对一次账号态，
 * 免得手机上已经确认成功却被过期状态挡回去。
 */
export function LoginSheet() {
  const open = useAccount((s) => s.loginOpen)
  const closeLogin = useAccount((s) => s.closeLogin)
  const refresh = useAccount((s) => s.refresh)

  const [phase, setPhase] = useState<Phase>('loading')
  const [qr, setQr] = useState('')
  const [tip, setTip] = useState('')
  const [needCore, setNeedCore] = useState(false)

  const pollRef = useRef<number | null>(null)
  const tokenRef = useRef('')
  // 同一时刻只允许一个扫码轮询请求（后端是长轮询，避免并发请求把
  // “已确认 / 已过期”等乱序状态互相覆盖）
  const checkingRef = useRef(false)
  // finish 幂等：成功回调与账号兜底可能同时命中，只收尾一次
  const doneRef = useRef(false)

  const stopPoll = () => {
    if (pollRef.current) {
      window.clearInterval(pollRef.current)
      pollRef.current = null
    }
  }

  /** 上游状态回传有时滞后（甚至先回 expired），用账号态兜底判断 */
  const checkLogged = async () => {
    try {
      const a = await accountApi.state()
      return Boolean(a?.logged_in)
    } catch {
      return false
    }
  }

  const finish = useCallback(async () => {
    if (doneRef.current) return
    doneRef.current = true
    stopPoll()
    setPhase('confirm')
    await refresh()
    await new Promise((r) => window.setTimeout(r, 600))
    closeLogin()
  }, [refresh, closeLogin])

  const loadQR = useCallback(async () => {
    stopPoll()
    doneRef.current = false
    checkingRef.current = false
    setPhase('loading')
    setTip('')
    setNeedCore(false)
    tokenRef.current = ''
    try {
      const r = await accountApi.qrCode()
      if (!r.ok || !r.qr || !r.token) {
        setPhase('error')
        setTip(r.description || '二维码没取到，点刷新重试')
        return
      }
      setQr(r.qr)
      tokenRef.current = r.token
      setPhase('wait')

      pollRef.current = window.setInterval(async () => {
        const t = tokenRef.current
        if (!t || checkingRef.current || doneRef.current) return
        checkingRef.current = true
        try {
          const s = await accountApi.qrCheck(t)
          // 等待期间可能已经换码 / 关闭弹窗，旧请求的状态一律丢弃
          if (tokenRef.current !== t || doneRef.current) return
          if (s.ok && s.logged_in) {
            await finish()
            return
          }
          if (s.description) setTip(s.description)
          const st = String(s.status ?? '').toLowerCase()
          if (st === 'wait' || st === 'new' || st === '1') setPhase('wait')
          else if (st === 'scan' || st === 'scanned' || st === '2') setPhase('scan')
          else if (st === 'success' || st === 'confirm' || st === '3') {
            await finish()
            return
          } else if (st === 'refresh' || st === '4') {
            // 上游要求换码：直接用后端刚取到的新码，不重载
            if (s.qr && s.token) {
              setQr(s.qr)
              tokenRef.current = s.token
              setPhase('wait')
              setTip('二维码已自动刷新')
            } else {
              void loadQR()
            }
          } else if (st === 'expired' || st === '5') {
            // 手机确认后上游可能先回 expired，而登录态还在后端换取/落盘。
            // 先停掉扫码状态轮询，进入“确认中”宽限，只按账号态判定，不立刻弹“已过期”。
            stopPoll()
            const cur = tokenRef.current
            if (await checkLogged()) {
              if (tokenRef.current === cur) await finish()
              return
            }
            if (tokenRef.current !== cur || doneRef.current) return
            setPhase('confirming')
            const started = Date.now()
            const GRACE_MS = 30000
            while (Date.now() - started < GRACE_MS) {
              await sleep(2000)
              if (tokenRef.current !== cur || doneRef.current) return
              if (await checkLogged()) {
                if (tokenRef.current === cur) await finish()
                return
              }
            }
            if (tokenRef.current === cur && !doneRef.current) setPhase('dead')
          } else if (st === 'cancel' || st === 'cancelled' || st === 'canceled' || st === '6') {
            stopPoll()
            setPhase('dead')
            setTip('手机上取消了登录')
          }
        } catch {
          /* 单次轮询失败忽略，下一轮继续 */
        } finally {
          checkingRef.current = false
        }
      }, 2000)
    } catch (err) {
      setPhase('error')
      const msg = String(err)
      // 取码失败多数不是上游拒绝，而是本地内核没起来
      if (/fetch|network|load failed|\b5\d\d\b/i.test(msg)) {
        setNeedCore(true)
        setTip('连不上本地内核，先把内核跑起来再刷新')
      } else {
        setTip(msg)
      }
    }
  }, [finish])

  // 打开就取码；关闭时清干净
  useEffect(() => {
    if (!open) {
      stopPoll()
      tokenRef.current = ''
      doneRef.current = false
      checkingRef.current = false
      setQr('')
      setTip('')
      setPhase('loading')
      setNeedCore(false)
      return
    }
    void loadQR()
    return () => stopPoll()
  }, [open, loadQR])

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

  const masked = phase !== 'wait'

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
          {qr ? (
            <button className={css.qrBtn} onClick={() => void loadQR()} title="点击刷新二维码">
              <QRCanvas src={qr} />
              {masked && <span className={css.qrMask}>{HINT[phase]}</span>}
            </button>
          ) : (
            <button className={css.qrPlaceholder} onClick={() => void loadQR()} disabled={phase === 'loading'}>
              {needCore ? '内核未启动，点这里重试' : phase === 'loading' ? '加载中…' : '取二维码失败，点这里重试'}
            </button>
          )}
        </div>

        <p className={css.hint}>{needCore ? '本地内核没连上' : HINT[phase]}</p>
        <p className={css.foot}>扫码后历史、收藏、预约会直接同步到本机</p>

        <div className={css.actions}>
          <button className={css.action} onClick={() => void loadQR()}>
            刷新二维码
          </button>
          <button className={css.action} onClick={closeLogin}>
            取消
          </button>
        </div>
        {tip && <p className={css.tip}>{tip}</p>}
      </div>
    </div>
  )
}
