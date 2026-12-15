import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev-only: serves src/renderer/dev/harness.html so components can be screenshotted without Electron.
export default defineConfig({
  root: resolve(__dirname, '../src/renderer/dev'),
  plugins: [react()],
  server: { port: Number(process.env.LF_HARNESS_PORT ?? 5199), strictPort: true, fs: { allow: [resolve(__dirname, '..')] } },
});
