// Editor screenshots for Tasks 16, 17 and 20. Fixtures stand in for node packs this branch does not register.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const fixtures = `${__dirname}/fixtures/`;

async function launch(): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, LABFLOW_TEST_CATALOG: `${fixtures}catalog.json`, LABFLOW_SETTINGS_FILE: `${fixtures}../../test-results/e2e-settings.json` },
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.lf-app');
  return { app, win };
}

async function open(win: Page, file: string): Promise<void> {
  expect(await win.evaluate((p) => window.lf.doc.open(p), `${fixtures}${file}`)).toMatchObject({ ok: true });
  await win.waitForSelector('.react-flow__node');
  await win.waitForTimeout(400);
}

async function menu(app: ElectronApplication, top: string, label: string): Promise<void> {
  await app.evaluate(({ Menu, BrowserWindow }, [t, l]) => {
    const m = Menu.getApplicationMenu()!.items.find((i) => i.label === t)!.submenu!.items.find((i) => i.label === l)!;
    m.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
  }, [top, label]);
}

test('diagram: three nodes and two typed wires', async () => {
  const { app, win } = await launch();
  await open(win, 'diagram.lfp');
  await expect(win.locator('.react-flow__node')).toHaveCount(3);
  await expect(win.locator('.react-flow__edge')).toHaveCount(2);
  await menu(app, 'View', 'Zoom In');
  await win.waitForTimeout(300);
  await win.locator('.lf-diagram').screenshot({ path: 'e2e/screenshots/diagram.png' });
  await app.close();
});

test('structures: a While loop with a shift register and a Case inside it', async () => {
  const { app, win } = await launch();
  await open(win, 'structures.lfp');
  await expect(win.locator('.lf-structure.kind-loop-while')).toHaveCount(1);
  await expect(win.locator('.lf-structure.kind-case')).toHaveCount(1);
  await expect(win.locator('.lf-border-port.shift')).toHaveCount(2);
  // Undo / redo round trip through main: add a tunnel from the border menu, then undo it.
  await win.locator('.kind-loop-while > .lf-border.top').click({ button: 'right' });
  await win.getByRole('menuitem', { name: 'Add Tunnel In' }).click();
  await expect(win.locator('.kind-loop-while > div > .lf-border-port.tunnel.left')).toHaveCount(2);
  await menu(app, 'Edit', 'Undo');
  await expect(win.locator('.kind-loop-while > div > .lf-border-port.tunnel.left')).toHaveCount(1);
  await win.locator('.lf-diagram').screenshot({ path: 'e2e/screenshots/structures.png' });
  await app.close();
});

test('inspector: a record bundle node shows its field-list editor', async () => {
  const { app, win } = await launch();
  await open(win, 'structures.lfp');
  await win.locator('.react-flow__node[data-id="b1"]').click();
  await menu(app, 'View', 'Inspector');
  const insp = win.getByTestId('inspector');
  await expect(insp).toBeVisible();
  await expect(insp.getByRole('button', { name: 'Add field' })).toBeVisible();
  await expect(insp.getByLabel('Field 1 name')).toHaveValue('vout');
  await win.screenshot({ path: 'e2e/screenshots/inspector.png' });
  await app.close();
});
