// The editor exposes the new language options. Program reentrancy in the Inspector, a conditional
// tunnel with its condition terminal, the For Loop stop terminal from the border menu, the Feedback Node's type.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const fixtures = `${__dirname}/fixtures/`;
const recovery = mkdtempSync(join(tmpdir(), 'lf-e2e-recovery-'));
test.afterAll(() => rmSync(recovery, { recursive: true, force: true }));

async function launch(): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      LABFLOW_TEST_CATALOG: `${fixtures}catalog.json`,
      LABFLOW_SETTINGS_FILE: `${fixtures}../../test-results/e2e-settings.json`,
      LABFLOW_RECOVERY_DIR: recovery,   // the edits below are never saved; keep them out of the user's recovery folder
      LABFLOW_TEST_DONT_SAVE: '1',
    },
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.lf-app');
  return { app, win };
}

async function menu(app: ElectronApplication, top: string, label: string): Promise<void> {
  await app.evaluate(({ Menu, BrowserWindow }, [t, l]) => {
    const m = Menu.getApplicationMenu()!.items.find((i) => i.label === t)!.submenu!.items.find((i) => i.label === l)!;
    m.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
  }, [top, label]);
}

test('lang: reentrancy, conditional tunnel, For Loop stop terminal and the Feedback Node in the editor', async () => {
  const { app, win } = await launch();
  expect(await win.evaluate((p) => window.lf.doc.open(p), `${fixtures}lang.lfp`)).toMatchObject({ ok: true });
  await win.waitForSelector('.react-flow__node');
  await win.waitForTimeout(400);

  // The conditional tunnel draws as [?] and has a condition terminal inside.
  await expect(win.locator('.kind-loop-for .lf-border-port.tunnel.mode-conditional')).toHaveText('[?]');
  await expect(win.locator('.kind-loop-for .react-flow__handle[data-handleid$="cond:o"]')).toHaveCount(1);

  // Program reentrancy: a file saved before the setting shows as reentrant; pick Non-reentrant.
  await menu(app, 'View', 'Inspector');
  const insp = win.getByTestId('inspector');
  await expect(insp).toBeVisible();
  const re = insp.getByLabel('Reentrancy');
  await expect(re).toHaveValue('');
  await re.selectOption('nonReentrant');
  await expect(re).toHaveValue('nonReentrant');
  await expect(re.locator('option')).toHaveCount(3);

  // For Loop: the border menu adds the stop terminal.
  await expect(win.locator('.kind-loop-for .lf-pill.stop')).toHaveCount(0);
  await win.locator('.kind-loop-for > .lf-border.top').click({ button: 'right' });
  await win.getByRole('menuitem', { name: 'Stop Terminal' }).click();
  await expect(win.locator('.kind-loop-for .lf-pill.stop')).toHaveCount(1);

  // Feedback Node: its type is set in the Inspector.
  const fb = win.locator('.react-flow__node[data-id$="/fb"]');
  const box = (await fb.boundingBox())!;
  await fb.click({ position: { x: box.width / 2, y: box.height - 3 } });   // below the wire that comes back into it
  await expect(insp.getByLabel('Feedback type')).toBeVisible();
  await win.screenshot({ path: 'e2e/screenshots/lang.png' });
  await app.close();
});
