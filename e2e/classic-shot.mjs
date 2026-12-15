// Screenshot: the Classic panel and diagram windows (palette at the cursor, pinned control palette,
// Tools palette) next to the default LabFlow layout, same program. Run: node e2e/classic-shot.mjs
// Writes e2e/screenshots/classic-harness.png and classic-harness-dark.png.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'e2e/screenshots');
mkdirSync(out, { recursive: true });

const port = Number(process.env.LF_HARNESS_PORT ?? 5199);
const server = await createServer({ configFile: resolve(root, 'e2e/harness.vite.config.ts'), server: { port, strictPort: true } });
await server.listen();
const browser = await chromium.launch(process.env.LF_CHROMIUM ? { executablePath: process.env.LF_CHROMIUM } : {});
let failed = false;
try {
  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 }, colorScheme: scheme, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => {
      failed = true;
      console.error('pageerror', e.message);
    });
    await page.goto(`http://localhost:${port}/classic-harness.html`);
    await page.waitForSelector('[data-testid=classic-diagram] .react-flow__node', { timeout: 15000 });
    await page.waitForTimeout(800);
    const counts = {
      palettes: await page.getByTestId('classic-palette').count(),
      tools: await page.getByTestId('classic-tools').count(),
      wires: await page.locator('[data-testid=classic-diagram] .lf-wire').count(),
    };
    console.log(scheme, counts);
    if (counts.palettes !== 2 || counts.tools !== 1 || counts.wires < 4) failed = true;
    await page.screenshot({ path: resolve(out, `classic-harness${scheme === 'dark' ? '-dark' : ''}.png`) });
    await ctx.close();
  }
} finally {
  await browser.close();
  await server.close();
}
if (failed) {
  console.error('classic-shot: checks failed');
  process.exit(1);
}
