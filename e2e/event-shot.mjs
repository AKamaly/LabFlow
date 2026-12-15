// Screenshot: a While loop around an event structure (hatched border, timeout terminal, header rows,
// event data on the inner left), and its Edit Events dialog. Run: node e2e/event-shot.mjs
// Writes e2e/screenshots/event-structure.png and event-structure-edit.png (and -dark).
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
    const ctx = await browser.newContext({ viewport: { width: 900, height: 560 }, colorScheme: scheme, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => {
      failed = true;
      console.error('pageerror', e.message);
    });
    await page.goto(`http://localhost:${port}/event-harness.html`);
    await page.waitForSelector('.lf-structure.kind-event .lf-event-header', { timeout: 15000 });
    await page.waitForTimeout(600);
    const rows = await page.locator('.lf-event-row').allTextContents();
    const data = await page.locator('.lf-event-data').allTextContents();
    console.log(scheme, { rows, data });
    if (rows.join('|') !== 'Setpoint : Value Change|Setpoint : Key Down' || data.join(',') !== 'source,type,old,new,key') failed = true;
    const suffix = scheme === 'dark' ? '-dark' : '';
    await page.screenshot({ path: resolve(out, `event-structure${suffix}.png`) });
    await page.locator('.lf-event-rows').dblclick();
    await page.waitForSelector('.lf-ev-dialog');
    await page.screenshot({ path: resolve(out, `event-structure-edit${suffix}.png`) });
    await ctx.close();
  }
} finally {
  await browser.close();
  await server.close();
}
if (failed) {
  console.error('event-shot: checks failed');
  process.exit(1);
}
