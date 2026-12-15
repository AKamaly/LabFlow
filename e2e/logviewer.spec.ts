import { _electron as electron, expect, test } from '@playwright/test';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';

let server: ViteDevServer;
let base = '';

test.beforeAll(async () => {
  server = await createServer({
    configFile: false, root: resolve('e2e/harness'), logLevel: 'error', plugins: [react()],
    server: { port: 0, host: '127.0.0.1', fs: { allow: [resolve('.')] } },
  });
  await server.listen();
  base = `http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}`;
});
test.afterAll(async () => {
  await server.close();
});

const launch = (query = '') => electron.launch({ args: [resolve('e2e/harness/electron-main.cjs')], env: { ...process.env, HARNESS_URL: `${base}/logviewer.html${query}` } });

test('the log viewer shows channels, plots the selected one, zooms and exports CSV', async () => {
  const app = await launch();
  const page = await app.firstWindow();
  await expect(page.getByRole('region', { name: 'Data log viewer' })).toBeVisible();
  await expect(page.getByRole('button', { name: /volts/ })).toBeVisible();
  await expect(page.locator('.uplot canvas').first()).toBeVisible();
  await expect(page.getByText('20,000 values')).toBeVisible();

  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Show all' }).click();

  await page.getByRole('button', { name: 'Export CSV' }).click();
  const out = await page.evaluate(() => (window as any).__export as { name: string; csv: string });
  expect(out.name).toBe('run_1-volts.csv');
  expect(out.csv.startsWith('index,time_s,volts (V)\r\n0,0,')).toBe(true);
  expect(out.csv.trim().split('\r\n')).toHaveLength(20_001);

  await page.screenshot({ path: 'e2e/screenshots/logviewer.png' });

  await page.getByRole('button', { name: /note/ }).click();
  await expect(page.getByText('limit reached')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/logviewer-text.png' });
  await app.close();
});

test('a truncated log shows a plain warning', async () => {
  const app = await launch('?truncated');
  const page = await app.firstWindow();
  await expect(page.getByRole('status')).toContainText('cut off while it was being written');
  await app.close();
});
