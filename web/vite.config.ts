import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 固定 5274，避免和旧版工程的 5273 打架；Tauri devUrl 也指向这里。
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5274,
    strictPort: true,
  },
  clearScreen: false,
})
