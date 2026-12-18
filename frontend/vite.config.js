import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:8000", changeOrigin: true },
      "/fleet": { target: "http://127.0.0.1:8000", changeOrigin: true },
      "/status": { target: "http://127.0.0.1:8000", changeOrigin: true },
      "/forecast": { target: "http://127.0.0.1:8000", changeOrigin: true },
      "/recommendation": { target: "http://127.0.0.1:8000", changeOrigin: true },
      "/history": { target: "http://127.0.0.1:8000", changeOrigin: true },
    },
  },
})
