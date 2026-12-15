// The update UI against a local test feed (run `npm run build` first). A development copy has updates
// off unless LABFLOW_UPDATE_FEED names a releases list; it then offers the release page (it cannot install itself).
// Covers the menu items, Settings > Updates (the automatic check toggle, saved), Check Now, the notice, Later, and
// Open Download Page. Writes e2e/screenshots/update-notice.png.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const root = `${__dirname}/..`;
const shots = `${__dirname}/screenshots`;
let server: Server;
let base = '';
let dir = '';

const feed = (v: string, file: string) => `version: ${v}\nfiles:\n  - url: ${file}\n    sha512: QUJD\n    size: 3\npath: ${file}\nsha512: QUJD\n`;

test.beforeAll(async () => {
  mkdirSync(shots, { recursive: true });
  dir = mkdtempSync(join(tmpdir(), 'lf-e2e-update-'));
  server = createServer((req, res) => {
    const url = req.url ?? '';
    if (url === '/releases.json') {
      const names = ['latest.yml', 'latest-mac.yml', 'latest-linux.yml'];
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify([
        { tag_name: 'v9.0.0', draft: false, prerelease: true, html_url: `${base}/page/v9.0.0`,
          assets: names.map((name) => ({ name, browser_download_url: `${base}/dl/v9.0.0/${name}` })) },
        { tag_name: 'v99.0.0', draft: true, prerelease: false, html_url: '', assets: [] },
      ]));
    } else if (url.startsWith('/dl/v9.0.0/latest')) {
      res.end(feed('9.0.0', 'LabFlow-9.0.0-arm64-mac.zip'));
    } else {
      res.statusCode = 404;
      res.end('not found');
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise((r) => server.close(r));
  rmSync(dir, { recursive: true, force: true });
});

async function launch(settings: string): Promise<{ app: ElectronApplication; win: Page }> {
  const env: Record<string, string> = { ...(process.env as Record<string, string>), LABFLOW_SETTINGS_FILE: settings, LABFLOW_TEST_DONT_SAVE: '1',
    LABFLOW_LOCALE: 'en', LABFLOW_UPDATE_FEED: `${base}/releases.json` };
  const app = await electron.launch({ args: ['.'], cwd: root, env });
  const win = await app.firstWindow();
  await win.waitForSelector('.lf-app');
  return { app, win };
}

const menu = (app: ElectronApplication) => app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((i) => ({
  label: i.label, items: i.submenu ? i.submenu.items.map((s) => s.label || s.type) : [] })));

function menuClick(app: ElectronApplication, top: string, label: string): Promise<void> {
  return app.evaluate(({ Menu, BrowserWindow }, [top, label]) => {
    const item = Menu.getApplicationMenu()!.items.find((i) => i.label === top)!.submenu!.items.find((i) => i.label === label)!;
    const w = BrowserWindow.getAllWindows()[0]!;
    item.click(undefined, w, w.webContents);
  }, [top, label]);
}

test('Check for Updates in the menu, Settings > Updates, the notice, Later and Open Download Page', async () => {
  const settings = join(dir, 'settings.json');
  const { app, win } = await launch(settings);
  try {
    const m = await menu(app);
    const help = m.find((x) => x.label === 'Help')!;
    expect(help.items.at(-1)).toBe('Third-Party Notices');
    if (process.platform === 'darwin') expect(m[0]!.items.slice(0, 2)).toEqual(['About LabFlow', 'Check for Updates…']);
    else expect(help.items).toContain('Check for Updates…');
    // The release page opens in the browser; here it is recorded instead.
    await app.evaluate(({ shell }) => {
      (globalThis as { __opened?: string[] }).__opened = [];
      shell.openExternal = async (u: string) => void (globalThis as { __opened?: string[] }).__opened!.push(u);
    });

    // Settings > Updates: the automatic check is on by default; turning it off is saved.
    await menuClick(app, 'LabFlow', 'Settings…');
    const section = win.getByTestId('update-settings');
    await expect(section).toBeVisible();
    const box = section.getByTestId('update-autocheck');
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect(box).not.toBeChecked();
    // The save goes through main and lands a moment later; nothing has to have written settings.json before it.
    const saved = () => (existsSync(settings) ? JSON.parse(readFileSync(settings, 'utf8')).updates?.autoCheck : 'no settings file yet');
    await expect.poll(saved).toBe(false);
    await box.check();
    await expect.poll(saved).toBe(true);

    // Check Now finds 9.0.0 (marked pre-release on GitHub; the newer draft is never offered).
    await section.getByRole('button', { name: 'Check Now' }).click();
    await win.getByTestId('settings-sheet').getByRole('button', { name: 'Close' }).click();
    const notice = win.getByTestId('update-notice');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('LabFlow 9.0.0 is available.');
    await win.screenshot({ path: `${shots}/update-notice.png` });
    await notice.getByRole('button', { name: 'Later' }).click();
    await expect(notice).toHaveCount(0);

    // A development copy cannot install itself: Download is Open Download Page.
    await menuClick(app, process.platform === 'darwin' ? 'LabFlow' : 'Help', 'Check for Updates…');
    await expect(notice).toBeVisible();
    await notice.getByRole('button', { name: 'Open Download Page' }).click();
    await expect(notice).toHaveCount(0);
    expect(await app.evaluate(() => (globalThis as { __opened?: string[] }).__opened)).toEqual([`${base}/page/v9.0.0`]);
  } finally {
    await app.close();
  }
});
