import { _electron as electron, expect, test } from '@playwright/test';
import pkg from '../package.json';

test('opens one secure window titled LabFlow', async () => {
  const app = await electron.launch({ args: ['.'] });
  const win = await app.firstWindow();
  expect(await win.title()).toBe('LabFlow');
  expect(await win.evaluate(() => window.lf.app.version())).toBe(pkg.version);
  expect(await win.evaluate(() => typeof (window as any).require)).toBe('undefined');
  const prefs = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences());
  expect(prefs).toMatchObject({ contextIsolation: true, nodeIntegration: false, sandbox: true });
  await app.close();
});

test('shell shows the sidebar, canvas, bottom dock and the TestFlow Agent button', async () => {
  const fixtures = `${__dirname}/fixtures/`;
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, LABFLOW_TEST_CATALOG: `${fixtures}catalog.json`, LABFLOW_SETTINGS_FILE: `${fixtures}../../test-results/e2e-settings.json` },
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.lf-app');
  expect(await win.evaluate((p) => window.lf.doc.open(p), `${fixtures}structures.lfp`)).toMatchObject({ ok: true });
  await win.waitForSelector('.react-flow__node');
  for (const sel of ['.lf-sidebar', '.lf-canvas', '.lf-bottom']) await expect(win.locator(sel)).toBeVisible();
  await expect(win.getByTestId('topbar-agent')).toBeVisible();
  await expect(win.locator('.lf-right')).toHaveCount(0);
  await win.waitForTimeout(400);
  await win.screenshot({ path: 'e2e/screenshots/shell.png' });
  await app.close();
});

test('runs add-two-numbers and shows 5', async () => {
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, LABFLOW_SETTINGS_FILE: `${__dirname}/../test-results/e2e-settings.json`, LABFLOW_TEST_DONT_SAVE: '1' },
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.lf-app');
  expect(await win.evaluate((p) => window.lf.doc.open(p), `${__dirname}/../examples/add-two-numbers.lfp`)).toMatchObject({ ok: true });
  await win.getByRole('radio', { name: 'Panel', exact: true }).click();
  const panel = win.getByTestId('panel-canvas');
  for (const [label, v] of [['A', '2'], ['B', '3']]) {
    const input = panel.getByLabel(label, { exact: true });
    await input.click();
    await input.fill(v);
    await input.press('Enter');
  }
  await expect(win.getByTestId('run-status')).toHaveText('Ready');
  // Cmd+R is a native menu accelerator; Playwright's synthetic keys reach the page, not the menu, so click
  // the Run > Run item the accelerator belongs to.
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const run = Menu.getApplicationMenu()!.items.find((i) => i.label === 'Run')!.submenu!.items.find((i) => i.label === 'Run')!;
    run.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
  });
  await expect(panel.getByLabel('Sum', { exact: true })).toHaveValue('5.000', { timeout: 10_000 });
  await app.close();
});
