import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 版本号只在 package.json 里维护一份，界面和 tauri.conf.json 都跟着它走
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string
}

// 固定 5274，避免和旧版工程的 5273 打架；Tauri devUrl 也指向这里。
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5274,
    strictPort: true,
  },
  clearScreen: false,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
})
