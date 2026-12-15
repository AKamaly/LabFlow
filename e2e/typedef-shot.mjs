// Screenshots the type definition editor into e2e/screenshots/. Run: node e2e/typedef-shot.mjs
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
let errors = 0;
try {
  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 580, height: 500 }, colorScheme: scheme, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => { errors++; console.error('pageerror', e.message); });
    page.on('console', (m) => { if (m.type() === 'error') { errors++; console.error('console', m.text()); } });
    await page.goto('http://localhost:5199/typedef.html');
    await page.getByRole('button', { name: 'Add Field' }).click();
    await page.getByLabel('Field 5 name').fill('ramp rate');
    await page.getByLabel('Field 5 name').press('Enter');
    await page.waitForTimeout(300);
    await page.screenshot({ path: resolve(out, `typedef-editor${scheme === 'dark' ? '-dark' : ''}.png`) });
    await ctx.close();
  }
} finally {
  await browser.close();
  await server.close();
}
if (errors) process.exit(1);
