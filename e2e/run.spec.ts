// Shell integration e2e (I1): build a program with Quick Add, wire it, run it in the real engine
// process, and read the indicator. Screenshots of the full window, light and dark.
import { mkdtempSync } from 'node:fs';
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
  await app.evaluate(({ Menu, BrowserWindow }, [t, l]) => {
    const m = Menu.getApplicationMenu()!.items.find((i) => i.label === t)!.submenu!.items.find((i) => i.label === l)!;
    m.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
  }, [top, label]);
}

async function quickAdd(app: ElectronApplication, win: Page, query: string, title: string): Promise<void> {
  await menu(app, 'Edit', 'Quick Add…');
  const qa = win.getByTestId('quick-add');
  await expect(qa).toBeVisible();
  await qa.getByRole('combobox').fill(query);
  await qa.getByRole('option', { name: new RegExp(`^${title}`) }).first().click();
  await expect(qa).toBeHidden();
}

async function setNumber(win: Page, label: string, value: string): Promise<void> {
  const input = win.getByTestId('panel-canvas').getByLabel(label, { exact: true });
  await input.click();
  await input.fill(value);
  await input.press('Enter');
}

test('Quick Add a sine, statistics and an indicator, wire them, run, and read the value', async () => {
  const { app, win } = await launch();
  await menu(app, 'File', 'New Program');
  await win.waitForSelector('[data-testid="diagram"]');
  // Point at the diagram so Quick Add places nodes there.
  const box = (await win.getByTestId('diagram').boundingBox())!;
  await win.mouse.move(box.x + 160, box.y + 140);

  await quickAdd(app, win, 'sine', 'Sine Wave');
  for (let i = 0; i < 3; i++) await quickAdd(app, win, 'numeric control', 'Numeric Control');
  await quickAdd(app, win, 'statistics', 'Signal Statistics');
  await quickAdd(app, win, 'numeric indicator', 'Numeric Indicator');
  await expect(win.locator('.react-flow__edge')).toHaveCount(5);
  await expect(win.getByTestId('run-status')).toHaveText('Ready');

  await menu(app, 'View', 'Split View');
  await setNumber(win, 'Numeric', '5');
  await setNumber(win, 'Numeric 2', '100');
  await setNumber(win, 'Numeric 3', '1000');
  await menu(app, 'Run', 'Run');
  const out = win.getByTestId('panel-canvas').getByLabel('Numeric 4', { exact: true });
  // Half a cycle of a unit sine: the mean is about 2/pi.
  await expect.poll(async () => Number(await out.inputValue()), { timeout: 10_000 }).toBeGreaterThan(0.6);
  expect(Number(await out.inputValue())).toBeLessThan(0.66);
  await expect(win.getByTestId('run-status')).toHaveText('Ready');

  await menu(app, 'View', 'Zoom to Fit');
  await win.waitForTimeout(400);
  await win.emulateMedia({ colorScheme: 'light' });
  await win.screenshot({ path: 'e2e/screenshots/shell-run.png' });
  await win.emulateMedia({ colorScheme: 'dark' });
  await win.waitForTimeout(300);
  await win.screenshot({ path: 'e2e/screenshots/shell-run-dark.png' });
  await app.close();
});

test('Quick Add from the Control Palette and Node Palette: the palettes mount and place items', async () => {
  const { app, win } = await launch();
  await menu(app, 'File', 'New Program');
  await win.waitForSelector('[data-testid="diagram"]');
  await menu(app, 'View', 'Node Palette');
  await menu(app, 'View', 'Control Palette');
  await expect(win.getByTestId('node-palette')).toBeVisible();
  await expect(win.getByTestId('control-palette')).toBeVisible();
  await win.getByTestId('control-palette').getByText('Image', { exact: true }).click();
  await menu(app, 'View', 'Split View');
  await expect(win.getByTestId('panel-canvas').locator('.lf-item[data-kind="image"]')).toHaveCount(1);
  await win.emulateMedia({ colorScheme: 'light' });
  await win.screenshot({ path: 'e2e/screenshots/shell-palettes.png' });
  await app.close();
});
