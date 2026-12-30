import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const API = process.env.API_URL ?? 'http://127.0.0.1:3000';
// API routes are served from the same origin; in dev, Vite proxies them to the API server.
const apiPaths = ['/auth', '/me', '/clans', '/invitations', '/healthz'];

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: Object.fromEntries(['core', 'contracts', 'client'].map(p =>
      [`@fh/${p}`, fileURLToPath(new URL(`../../packages/${p}/src/index.ts`, import.meta.url))])),
  },
  server: { port: 5173, proxy: Object.fromEntries(apiPaths.map(p => [p, { target: API, changeOrigin: false }])) },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 800 },
});
