// The Representation menu in the inspector: a numeric control switched between number kinds keeps a converted
// value (saturating, like LabVIEW) and a 64-bit unsigned control shows and keeps every digit.
import { _electron as electron, expect, test } from '@playwright/test';

const fixtures = `${__dirname}/fixtures/`;

test('numeric control: representation menu converts the value and u64 keeps every digit', async () => {
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, LABFLOW_SETTINGS_FILE: `${fixtures}../../test-results/e2e-settings.json`, LABFLOW_TEST_DONT_SAVE: '1' },
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.lf-app');
  expect(await win.evaluate((p) => window.lf.doc.open(p), `${fixtures}representation.lfp`)).toMatchObject({ ok: true });
  await win.getByRole('radio', { name: 'Panel', exact: true }).click();
  const panel = win.getByTestId('panel-canvas');
  const input = panel.getByLabel('Count', { exact: true });
  await expect(input).toHaveValue('300.700');

  await panel.locator('.lf-item[data-id="count"] .lf-item-label').click();
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const m = Menu.getApplicationMenu()!.items.find((i) => i.label === 'View')!.submenu!.items.find((i) => i.label === 'Inspector')!;
    m.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
  });
  const repr = win.getByTestId('inspector').getByLabel('Representation');
  await expect(repr).toHaveValue('f64');

  // 300.7 does not fit in a byte: it saturates to 255 and the display drops its decimals.
  await repr.selectOption('u8');
  await expect(input).toHaveValue('255');
  await expect(panel.locator('[data-repr="u8"]')).toHaveCount(1);

  // A u64 holds 2^64 - 1 exactly, past what a double can.
  await repr.selectOption('u64');
  await input.click();
  await input.fill('18446744073709551615');
  await input.press('Enter');
  await expect(input).toHaveValue('18446744073709551615');
  await win.screenshot({ path: 'test-results/representation.png' });
  await app.close();
});
