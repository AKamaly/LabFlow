import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { devCsp, PROD_CSP } from './src/shared/csp';

// Production CSP (Global Constraints): src/shared/csp.ts says what each directive allows and why (no lfpack: scripts).
export { PROD_CSP };

function cspPlugin(): Plugin {
  let dev = false;
  return {
    name: 'labflow-csp',
    configResolved(config) {
      dev = config.command === 'serve';
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        let csp = PROD_CSP;
        if (dev) {
          const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
            (m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`,
          );
          csp = devCsp(hashes);
        }
        return html.replace('%LF_CSP%', csp);
      },
    },
  };
}

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        // native-host: the process native.call and the .NET nodes run in (src/engine/native/client.ts).
        input: { index: resolve('src/main/index.ts'), 'host-entry': resolve('src/engine/host-entry.ts'), 'native-host': resolve('src/engine/native/host.mts') },
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: resolve('src/preload/index.ts') },
      },
    },
  },
  renderer: {
    root: resolve('src/renderer'),
    build: {
      rollupOptions: {
        input: { index: resolve('src/renderer/index.html') },
      },
    },
    plugins: [react(), cspPlugin()],
  },
});
