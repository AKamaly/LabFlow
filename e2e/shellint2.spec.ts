// Shell integration 2 e2e: Find, the Instruments window with the simulators, a breakpoint and one step, the
// Examples browser opening a copy of an example, the Help window, and full-window screenshots light and dark.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

async function launch(): Promise<{ app: ElectronApplication; win: Page; examples: string }> {
  const examples = mkdtempSync(join(tmpdir(), 'lf-e2e-examples-'));
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      LABFLOW_SETTINGS_FILE: join(__dirname, '../test-results/e2e-settings.json'),
      LABFLOW_RECOVERY_DIR: mkdtempSync(join(tmpdir(), 'lf-e2e-recovery-')),
      LABFLOW_USER_EXAMPLES: examples,
      LABFLOW_TEST_DONT_SAVE: '1',
    },
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.lf-app');
  return { app, win, examples };
}

async function menu(app: ElectronApplication, top: string, label: string): Promise<void> {
  await app.evaluate(({ Menu, BrowserWindow }, [t, l]) => {
    const m = Menu.getApplicationMenu()!.items.find((i) => i.label === t)!.submenu!.items.find((i) => i.label === l)!;
    m.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
  }, [top, label]);
}

test('Find, Instruments with the simulators, Examples and Help', async () => {
  const { app, win, examples } = await launch();
  expect(await win.evaluate((p) => window.lf.doc.open(p), join(__dirname, '../examples/add-two-numbers.lfp'))).toMatchObject({ ok: true });
  await win.waitForSelector('.react-flow__node');

  await menu(app, 'Edit', 'Find…');
  const find = win.getByTestId('find-panel');
  await expect(find).toBeVisible();
  await find.getByRole('textbox', { name: 'Find' }).fill('add');
  await expect(find.locator('li').first()).toBeVisible();
  await find.getByRole('button', { name: 'Close Find' }).click();
  await expect(find).toBeHidden();

  await menu(app, 'Tools', 'Instruments…');
  const inst = win.getByTestId('instruments-window');
  await expect(inst).toBeVisible();
  for (const r of ['SIM::DMM', 'SIM::PSU', 'SIM::SCOPE']) await expect(inst.getByTestId(`resource-${r}`)).toBeVisible({ timeout: 15_000 });
  await inst.getByRole('button', { name: 'Close' }).first().click();
  await expect(inst).toBeHidden();

  await menu(app, 'Tools', 'Examples…');
  const ex = win.getByTestId('examples-browser');
  await expect(ex).toBeVisible();
  const before = await win.locator('.lf-tab').count();
  await ex.getByTestId('example-card').first().getByRole('button', { name: /^Open / }).click();
  await expect(ex).toBeHidden();
  await expect.poll(() => win.locator('.lf-tab').count()).toBe(before + 1);
  expect(await win.evaluate(async () => (await window.lf.doc.list()).map((d) => d.path))).toEqual(
    expect.arrayContaining([expect.stringContaining(examples)]));

  await menu(app, 'Help', 'LabFlow Help');
  const help = win.getByTestId('help-window');
  await expect(help).toBeVisible();
  await win.keyboard.press('Escape');
  if (await help.isVisible()) await help.click({ position: { x: 4, y: 4 } });
  await expect(help).toBeHidden();
  await app.close();
});

test('a breakpoint pauses the run, Step Over steps once, and the run finishes', async () => {
  const { app, win } = await launch();
  expect(await win.evaluate((p) => window.lf.doc.open(p), join(__dirname, '../examples/add-two-numbers.lfp'))).toMatchObject({ ok: true });
  await win.waitForSelector('.react-flow__node-lfNode');
  await win.locator('.react-flow__node-lfNode').first().click();
  await menu(app, 'Run', 'Toggle Breakpoint');
  await menu(app, 'Run', 'Run');
  await expect(win.getByTestId('pause-button')).toHaveClass(/paused/, { timeout: 10_000 });
  await win.getByTestId('step-over-button').click();
  await expect(win.getByTestId('pause-button')).toHaveClass(/paused/);
  await win.getByTestId('pause-button').click();
  await expect(win.getByTestId('run-status')).toHaveText('Ready', { timeout: 10_000 });

  // The full window in the default layout, light and dark.
  await menu(app, 'View', 'Zoom to Fit');
  await win.waitForTimeout(400);
  await win.emulateMedia({ colorScheme: 'light' });
  await win.screenshot({ path: 'e2e/screenshots/shellint2-window.png' });
  await win.emulateMedia({ colorScheme: 'dark' });
  await win.waitForTimeout(300);
  await win.screenshot({ path: 'e2e/screenshots/shellint2-window-dark.png' });
  await app.close();
});

test('a typedef in the project opens in the type editor (I22)', async () => {
  const { writeFileSync } = await import('node:fs');
  const { serializeTypeDef, newTypeDef } = await import('../src/shared/model/typedef');
  const { serializeProject } = await import('../src/shared/model/schema');
  const dir = mkdtempSync(join(tmpdir(), 'lf-e2e-td-'));
  writeFileSync(join(dir, 'Volt.lftype'), serializeTypeDef(newTypeDef('Volt', { k: 'f64' })));
  writeFileSync(join(dir, 'Bench.lfproj'), serializeProject({ format: 'labflow.project', version: 1, name: 'Bench', programs: ['Volt.lftype'], instruments: [] }));
  const { app, win } = await launch();
  expect(await win.evaluate((p) => window.lf.project.open(p), join(dir, 'Bench.lfproj'))).toMatchObject({ ok: true });
  await win.getByTestId('program-Volt.lftype').getByRole('button').first().click();
  const sheet = win.getByTestId('typedef-sheet');
  await expect(sheet).toBeVisible();
  await win.waitForTimeout(300);
  await win.screenshot({ path: 'e2e/screenshots/shellint2-typedef.png' });
  await sheet.getByRole('button', { name: 'Close' }).first().click();
  await expect(sheet).toBeHidden();
  await app.close();
});
