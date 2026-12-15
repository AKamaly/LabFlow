// Title bar: the TestFlow Agent button opens TestFlow in the browser (the TestFlow Agent is TestFlow's hosted
// product), and so do Sign in and Sign up. Main owns the URLs; the renderer only invokes a fixed IPC.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';

const opened = (app: ElectronApplication) => app.evaluate(() => (globalThis as { opened?: string[] }).opened ?? []);

test('top bar: the TestFlow Agent button, Sign in and Sign up open TestFlow in the browser', async () => {
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      LABFLOW_SETTINGS_FILE: join(mkdtempSync(join(tmpdir(), 'lf-e2e-account-')), 'settings.json'),
      LABFLOW_RECOVERY_DIR: mkdtempSync(join(tmpdir(), 'lf-e2e-recovery-')),
      LABFLOW_TEST_DONT_SAVE: '1',
      LABFLOW_LOCALE: 'en',
    },
  });
  try {
    // Record the URL instead of opening a browser.
    await app.evaluate(({ shell }) => {
      (globalThis as { opened?: string[] }).opened = [];
      shell.openExternal = async (url: string) => { (globalThis as { opened?: string[] }).opened!.push(url); };
    });
    const win = await app.firstWindow();
    await win.waitForSelector('.lf-app');
    const agent = win.getByTestId('topbar-agent');
    await expect(agent).toBeVisible();
    await expect(agent).toHaveAttribute('title', 'TestFlow Agent: opens TestFlow in your browser');
    await expect(agent).toHaveAccessibleName('TestFlow Agent');
    await win.screenshot({ path: 'e2e/screenshots/account-bar.png' });

    // The button opens TestFlow; no dock or pane appears in LabFlow.
    await agent.click();
    await expect.poll(() => opened(app)).toEqual(['https://app.testflowinc.com/?utm_source=labflow&utm_medium=app&utm_campaign=agent-button']);
    await expect(win.locator('.lf-right')).toHaveCount(0);

    // View > TestFlow Agent does the same.
    await app.evaluate(({ Menu, BrowserWindow }) => {
      const item = Menu.getApplicationMenu()!.items.find((i) => i.label === 'View')!.submenu!.items.find((i) => i.label === 'TestFlow Agent')!;
      item.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
    });
    await expect.poll(async () => (await opened(app)).length).toBe(2);
    expect((await opened(app))[1]).toBe('https://app.testflowinc.com/?utm_source=labflow&utm_medium=app&utm_campaign=agent-button');

    // Sign in and Sign up are links to the web app.
    await win.getByTestId('topbar-sign-in').click();
    await win.getByTestId('topbar-sign-up').click();
    await expect.poll(async () => (await opened(app)).length).toBe(4);
    const [, , signIn, signUp] = await opened(app);
    expect(signIn).toBe('https://app.testflowinc.com/?utm_source=labflow&utm_medium=app&utm_campaign=sign-in');
    expect(signUp).toMatch(/^https:\/\/app\.testflowinc\.com\/sign-up\?/);
  } finally {
    await app.close();
  }
});
