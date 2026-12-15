// Closing a running program stops its run (abort, wait for cleanup) instead of leaving it driving
// the bench with no way to abort it. LABFLOW_TEST_DONT_SAVE answers the "Stop the run and close?" prompt with Stop.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

async function launch(): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      LABFLOW_SETTINGS_FILE: join(__dirname, '../test-results/e2e-settings.json'),
      LABFLOW_RECOVERY_DIR: mkdtempSync(join(tmpdir(), 'lf-e2e-recovery-')),
      LABFLOW_TEST_DONT_SAVE: '1',
    },
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.lf-app');
  return { app, win };
}

async function menu(app: ElectronApplication, top: string, label: string): Promise<void> {
  await app.evaluate(({ Menu, BrowserWindow }, [tp, l]) => {
    const m = Menu.getApplicationMenu()!.items.find((i) => i.label === tp)!.submenu!.items.find((i) => i.label === l)!;
    m.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
  }, [top, label]);
}

const running = (app: ElectronApplication) => app.evaluate(() => (globalThis as { __lfRunning?: () => string[] }).__lfRunning?.() ?? ['no hook']);

test('closing the tab of a running program aborts its run', async () => {
  // A loop that counts to two billion: it is still running when the tab closes.
  const doc = JSON.parse(readFileSync(join(__dirname, '../examples/while-until-limit.lfp'), 'utf8'));
  doc.panel.items.find((i: { id: string }) => i.id === 'limit').value = 2_000_000_000;
  const file = join(mkdtempSync(join(tmpdir(), 'lf-e2e-c1-')), 'long-count.lfp');
  writeFileSync(file, JSON.stringify(doc));

  const { app, win } = await launch();
  const opened = await win.evaluate((p) => (window as unknown as { lf: { doc: { open(p: string): Promise<{ ok: boolean }> } } }).lf.doc.open(p), file);
  expect(opened.ok).toBe(true);
  await menu(app, 'Run', 'Run');
  await expect.poll(() => running(app)).toHaveLength(1);
  await menu(app, 'File', 'Close');
  await expect.poll(() => running(app), { timeout: 8000 }).toEqual([]);
  // A new run of the reopened file starts at once: nothing is left holding the engine.
  await win.evaluate((p) => (window as unknown as { lf: { doc: { open(p: string): Promise<unknown> } } }).lf.doc.open(p), file);
  await menu(app, 'Run', 'Run');
  await expect.poll(() => running(app)).toHaveLength(1);
  // Quit with it running: the quit path aborts it too, and the app exits.
  const proc = app.process();
  const exited = new Promise<void>((r) => proc.once('exit', () => r()));
  await app.evaluate(({ app: a }) => a.quit());
  await Promise.race([exited, new Promise((_, rej) => setTimeout(() => rej(new Error('LabFlow did not quit')), 10_000))]);
});
