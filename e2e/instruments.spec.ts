// Instruments window: Bluetooth and system console ports are not listed, unknown serial ports sit in their own
// "Other serial ports" group below the instruments, and the window says how GPIB, PXI and VXI instruments open.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

async function launch(): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      LABFLOW_SETTINGS_FILE: join(__dirname, '../test-results/e2e-instruments-settings.json'),
      LABFLOW_RECOVERY_DIR: mkdtempSync(join(tmpdir(), 'lf-e2e-recovery-')),
      LABFLOW_USER_EXAMPLES: mkdtempSync(join(tmpdir(), 'lf-e2e-examples-')),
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

test('the scan leaves out Bluetooth and console ports and groups unknown serial ports apart', async () => {
  const { app, win } = await launch();
  await menu(app, 'Tools', 'Instruments…');
  const inst = win.getByTestId('instruments-window');
  await expect(inst.getByTestId('resource-SIM::SCOPE')).toBeVisible({ timeout: 20_000 });
  await expect(inst.getByTestId('instruments-visa-note')).toContainText('GPIB0::5::INSTR');

  const all = await inst.locator('[data-testid^="resource-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice('resource-'.length)));
  for (const r of all) expect(r).not.toMatch(/Bluetooth|debug-console|wlan-debug/i);

  // Every port in the other group comes after the simulators, under its own heading.
  const other = inst.getByTestId('instruments-other-serial');
  const otherRows = await other.locator('[data-testid^="resource-"]').count();
  if (otherRows > 0) {
    await expect(other.getByRole('heading', { name: 'Other serial ports' })).toBeVisible();
    const lastSim = all.indexOf('SIM::SCOPE');
    const firstOther = all.indexOf((await other.locator('[data-testid^="resource-"]').first().getAttribute('data-testid'))!.slice('resource-'.length));
    expect(firstOther).toBeGreaterThan(lastSim);
  }
  test.info().annotations.push({ type: 'serial', description: `listed ${all.length} resources, ${otherRows} in Other serial ports: ${all.join(' | ')}` });
  await inst.screenshot({ path: join(__dirname, '../test-results/instruments-window.png') });
  await app.close();
});
