// The app in English and Arabic (run `npm run build` first). Arabic lays the shell out right to left
// while the diagram and panel canvases stay left to right, in the LabFlow layout and in the Classic panel
// window. The Language setting reloads the windows in the new language and persists. Writes one screenshot per
// locale and window to e2e/screenshots/.
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const root = `${__dirname}/..`;
const example = `${root}/examples/add-two-numbers.lfp`;
const shots = `${__dirname}/screenshots`;
const settingsFile = (name: string) => `${root}/test-results/i18n-${name}-settings.json`;

async function launch(settings: string, locale?: string): Promise<{ app: ElectronApplication; win: Page }> {
  const env: Record<string, string> = { ...(process.env as Record<string, string>), LABFLOW_SETTINGS_FILE: settings, LABFLOW_TEST_DONT_SAVE: '1' };
  delete env['LABFLOW_LOCALE'];
  if (locale) env['LABFLOW_LOCALE'] = locale;
  const app = await electron.launch({ args: ['.'], cwd: root, env });
  const win = await app.firstWindow();
  await win.waitForSelector('.lf-app');
  return { app, win };
}

async function page(app: ElectronApplication, selector: string): Promise<Page> {
  for (let i = 0; i < 100; i++) {
    for (const p of app.windows()) if (!p.isClosed() && (await p.locator(selector).count().catch(() => 0))) return p;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`No window shows ${selector}`);
}

const dirOf = (p: Page) => p.evaluate(() => [document.documentElement.lang, document.documentElement.dir]);
const menuLabels = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((i) => i.label));

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

for (const locale of ['en', 'ar'] as const) {
  test(`the ${locale} build: shell direction, canvases left to right, and the Classic panel window`, async () => {
    const settings = settingsFile(locale);
    rmSync(settings, { force: true });
    const { app, win } = await launch(settings, locale);
    const rtl = locale === 'ar';
    expect(await dirOf(win)).toEqual([locale, rtl ? 'rtl' : 'ltr']);
    expect(await win.evaluate(() => window.lf.i18n.locale)).toBe(locale);
    expect((await menuLabels(app)).includes(rtl ? 'ملف' : 'File')).toBe(true);

    expect(await win.evaluate((p) => window.lf.doc.open(p), example)).toMatchObject({ ok: true });
    await win.waitForSelector('.react-flow__node');
    await expect(win.getByTestId('diagram')).toHaveAttribute('dir', 'ltr');
    // The project sidebar sits on the reading-start side: left in English, right in Arabic.
    const sidebar = await win.locator('.lf-sidebar').boundingBox();
    const width = await win.evaluate(() => window.innerWidth);
    expect(sidebar).not.toBeNull();
    if (rtl) expect(sidebar!.x).toBeGreaterThan(width / 2);
    else expect(sidebar!.x).toBeLessThan(width / 2);
    await win.screenshot({ path: `${shots}/i18n-main-${locale}.png` });

    // Classic: the panel window reads in the same direction, and its canvas stays left to right.
    await win.evaluate(() => window.lf.classic!.setLayout('classic'));
    const panel = await page(app, '[data-testid=classic-panel]');
    await panel.waitForSelector('.lf-item');
    expect(await dirOf(panel)).toEqual([locale, rtl ? 'rtl' : 'ltr']);
    await expect(panel.getByTestId('panel-canvas')).toHaveAttribute('dir', 'ltr');
    await panel.screenshot({ path: `${shots}/i18n-classic-panel-${locale}.png` });
    await app.close();
  });
}

test('the Language setting reloads the windows in Arabic and persists', async () => {
  const settings = settingsFile('switch');
  rmSync(settings, { force: true });
  let { app, win } = await launch(settings);
  expect(await win.evaluate(() => window.lf.i18n.setting)).toBe('system');
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const item = Menu.getApplicationMenu()!.getMenuItemById('app.settings')!;
    const w = BrowserWindow.getAllWindows()[0]!;
    item.click(undefined, w, w.webContents);
  });
  const lang = win.getByTestId('language-settings');
  await expect(lang).toBeVisible();
  await Promise.all([win.waitForEvent('load'), lang.locator('[data-lang=ar]').click()]);
  await win.waitForSelector('.lf-app');
  expect(await dirOf(win)).toEqual(['ar', 'rtl']);
  expect((await menuLabels(app)).includes('ملف')).toBe(true);
  expect(JSON.parse(readFileSync(settings, 'utf8'))).toMatchObject({ language: 'ar' });
  await app.close();

  ({ app, win } = await launch(settings));
  expect(await dirOf(win)).toEqual(['ar', 'rtl']);
  await win.evaluate(() => window.lf.i18n.setLanguage('system'));
  await app.close();
});
