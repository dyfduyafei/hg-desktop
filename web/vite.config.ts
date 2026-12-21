import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 版本号只在 package.json 里维护一份，界面和 tauri.conf.json 都跟着它走
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string
}

// 固定 5274，避免和旧版工程的 5273 打架；Tauri devUrl 也指向这里。
// host: true 让局域网设备（手机/另一台 Mac）也能打开；
// /api 与 /stream 由 dev server 反代到本机内核，这样前端一律用同源相对路径，
// 内核保持只听 127.0.0.1，不需要暴露到局域网。
const CORE = 'http://127.0.0.1:8791'

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5274,
    strictPort: true,
    proxy: {
      '/api': { target: CORE, changeOrigin: true },
      '/stream': { target: CORE, changeOrigin: true },
      '/vstream': { target: CORE, changeOrigin: true },
    },
  },
  clearScreen: false,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
})
