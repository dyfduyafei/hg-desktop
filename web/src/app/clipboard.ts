/** 给剪贴板 API 加超时：部分内嵌 WebView 不拒绝授权，也会让 Promise 一直 pending。 */
export async function copyText(text: string, timeoutMs = 2500): Promise<void> {
  let timer = 0
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error('clipboard timeout')), timeoutMs)
  })

  try {
    if (navigator.clipboard?.writeText) {
      await Promise.race([navigator.clipboard.writeText(text), timeout])
      return
    }
  } catch {
    // 走到下面的 textarea 兜底
  } finally {
    window.clearTimeout(timer)
  }

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '-9999px'
  textarea.style.left = '-9999px'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  textarea.setSelectionRange(0, text.length)

  try {
    const ok = document.execCommand('copy')
    if (!ok) throw new Error('execCommand copy failed')
  } finally {
    textarea.remove()
  }
}
