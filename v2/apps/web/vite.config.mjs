import { defineConfig } from 'vite'
const api = 'http://127.0.0.1:' + (process.env.SR_V2_PORT || 5321)
export default defineConfig({
  server: {
    host: '127.0.0.1',
    strictPort: true,
    port: Number(process.env.SR_V2_WEB_PORT || 5273),
    proxy: { '/v1': { target: api, timeout: 0, proxyTimeout: 0 }, '/health': api },
  },
  build: { sourcemap: true },
})
