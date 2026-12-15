// A program named on the command line opens in a tab once the window has loaded. That is how the
// Windows installer's .lfp association starts LabFlow (`LabFlow.exe "C:\...\a.lfp"`). Dev build; run `npm run build`
// first. The packaged Windows run of the same thing is in e2e/packaged-win.spec.ts.
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

test('a .lfp on the command line opens in a tab and runs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lf-argv-'));
  const file = join(dir, 'from argv.lfp');
  copyFileSync(resolve(__dirname, '../examples/add-two-numbers.lfp'), file);
  const app = await electron.launch({
    args: ['.', file, join(dir, 'missing.lfp'), join(dir, 'notes.txt')],
    env: { ...process.env, LABFLOW_SETTINGS_FILE: join(dir, 'settings.json'), LABFLOW_TEST_DONT_SAVE: '1', LABFLOW_RECOVERY_DIR: join(dir, 'recovery') },
  });
  try {
    const win = await app.firstWindow();
    await win.waitForSelector('.lf-app');
    await expect.poll(async () => (await win.evaluate(() => window.lf.doc.list())).map((d) => d.path), { timeout: 10_000 }).toContain(file);
    // Only the program that exists was opened, once.
    expect((await win.evaluate(() => window.lf.doc.list())).filter((d) => d.path !== null).map((d) => d.path)).toEqual([file]);
    await win.getByRole('radio', { name: 'Panel', exact: true }).click();
    await expect(win.getByTestId('run-status')).toHaveText('Ready');
    await app.evaluate(({ Menu, BrowserWindow }) => {
      const run = Menu.getApplicationMenu()!.items.find((i) => i.label === 'Run')!.submenu!.items.find((i) => i.label === 'Run')!;
      run.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
    });
    await expect(win.getByTestId('panel-canvas').getByLabel('Sum', { exact: true })).toHaveValue('5.000', { timeout: 15_000 });
  } finally {
    await app.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  }
});
