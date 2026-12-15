// Screenshot: the debug harness mid-highlight (a real program running under Highlight Flow, with a breakpoint
// and two probes). Run: node e2e/debug-shot.mjs   Writes e2e/screenshots/debug-highlight.png (and -dark).
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'e2e/screenshots');
mkdirSync(out, { recursive: true });

const server = await createServer({ configFile: resolve(root, 'e2e/harness.vite.config.ts') });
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
    await page.goto('http://localhost:5199/debug-harness.html');
    // Mid-highlight: Add is running and the value from Multiply is travelling along the wire into it.
    await page.waitForSelector('.react-flow__node[data-id="add"] .lf-node.dbg-running', { timeout: 15000 });
    await page.waitForSelector('.lf-flow-dot');
    await page.waitForTimeout(280);   // about 70% of the way, past the value bubble
    const dots = await page.locator('.lf-flow-dot').count();
    const bubbles = await page.locator('.lf-value-bubble').count();
    const ring = await page.locator('.react-flow__node[data-id="ge"] .lf-node.dbg-break').count();
    const probeRows = await page.locator('.lf-probes tbody tr').count();
    console.log(scheme, { dots, bubbles, ring, probeRows });
    if (!dots || !bubbles || ring !== 1 || probeRows !== 2) failed = true;
    await page.screenshot({ path: resolve(out, `debug-highlight${scheme === 'dark' ? '-dark' : ''}.png`) });
    // Then the run stops at the breakpoint on Greater or Equal.
    await page.waitForSelector('.react-flow__node[data-id="ge"] .lf-node.dbg-paused', { timeout: 15000 });
    await ctx.close();
  }
} finally {
  await browser.close();
  await server.close();
}
if (failed) {
  console.error('debug-shot: checks failed');
  process.exit(1);
}
