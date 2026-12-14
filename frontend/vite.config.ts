import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

// In development /api is forwarded to the local backend, so no CORS setup is needed.
// In production the site calls VITE_API_URL directly.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const proxy = { '/api': { target: env.DEV_API_PROXY || 'http://localhost:8787', changeOrigin: true } }
  return {
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': fileURLToPath(new URL('./src/shared', import.meta.url)) } },
    server: { port: 5199, proxy },
    preview: { port: 5199, proxy },
  }
})
