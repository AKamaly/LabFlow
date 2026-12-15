// The Classic layout in the built app (run `npm run build` first). Two linked windows per program, the
// palette at the cursor, click-to-wire, tip strips, Delete, Cmd+E, Tile Left and Right, and the setting persisting.
// Writes one screenshot per window, light and dark, to e2e/screenshots/.
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const root = `${__dirname}/..`;
const settings = `${root}/test-results/classic-settings.json`;
const example = `${root}/examples/add-two-numbers.lfp`;
const shots = `${__dirname}/screenshots`;

async function launch(classic = false): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await electron.launch({ args: ['.'], cwd: root, env: { ...process.env, LABFLOW_SETTINGS_FILE: settings, LABFLOW_TEST_DONT_SAVE: '1' } });
  const win = await app.firstWindow();
  await win.waitForSelector('.lf-app');
  if (classic) await win.evaluate(() => window.lf.classic!.setLayout('classic'));
  return { app, win };
}

async function page(app: ElectronApplication, selector: string): Promise<Page> {
  for (let i = 0; i < 100; i++) {
    for (const p of app.windows()) if (!p.isClosed() && (await p.locator(selector).count().catch(() => 0))) return p;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`No window shows ${selector}`);
}

/** Clicks a menu item as if it came from the window whose title ends with `from`. */
function menuClick(app: ElectronApplication, top: string, label: string, from: string): Promise<void> {
  return app.evaluate(({ Menu, BrowserWindow }, [top, label, from]) => {
    const item = Menu.getApplicationMenu()!.items.find((i) => i.label === top)!.submenu!.items.find((i) => i.label === label)!;
    const w = BrowserWindow.getAllWindows().find((x) => x.getTitle().endsWith(from))!;
    item.click(undefined, w, w.webContents);
  }, [top, label, from]);
}

const windowsInfo = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ title: w.getTitle(), bounds: w.getBounds(), visible: w.isVisible() })));

const docOf = async (win: Page) => (await win.evaluate(() => window.lf.doc.list()))[0]?.doc;

test.beforeAll(() => {
  rmSync(settings, { force: true });
  mkdirSync(shots, { recursive: true });
});

test('the layout setting persists and Classic opens two linked windows per program', async () => {
  let { app, win } = await launch();
  expect(await win.evaluate(() => window.lf.classic!.getLayout())).toBe('labflow');
  expect(await win.evaluate((p) => window.lf.doc.open(p), example)).toMatchObject({ ok: true });
  await win.waitForSelector('.react-flow__node');
  await win.screenshot({ path: `${shots}/classic-default-layout.png` });

  // Settings > Layout > Classic.
  await menuClick(app, 'LabFlow', 'Settings…', 'LabFlow');
  await win.getByRole('radio', { name: 'Classic' }).click();
  await win.getByTestId('settings-sheet').getByRole('button', { name: 'Close' }).click();
  const panel = await page(app, '[data-testid=classic-panel]');
  const diagram = await page(app, '[data-testid=classic-diagram]');
  await expect(win.getByTestId('classic-home')).toBeVisible();
  expect((await windowsInfo(app)).map((w) => w.title).sort()).toEqual(['Add Two Numbers Diagram', 'Add Two Numbers Panel', 'LabFlow']);
  await expect(panel.locator('.lf-item')).toHaveCount(3);
  await expect(diagram.locator('.react-flow__node')).toHaveCount(4);
  expect(JSON.parse(readFileSync(settings, 'utf8'))).toMatchObject({ layout: 'classic' });
  await app.close();

  // A new launch keeps Classic: a program opens in its two windows.
  ({ app, win } = await launch());
  expect(await win.evaluate(() => window.lf.classic!.getLayout())).toBe('classic');
  await win.evaluate((p) => window.lf.doc.open(p), example);
  await page(app, '[data-testid=classic-panel]');
  await page(app, '[data-testid=classic-diagram]');
  await app.close();
});

test('Cmd+E brings back the other window, Tile Left and Right, and closing windows', async () => {
  const { app, win } = await launch(true);
  await win.evaluate((p) => window.lf.doc.open(p), example);
  await page(app, '[data-testid=classic-diagram]');
  // Closing the diagram window hides it; the program stays open.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle().endsWith('Diagram'))!.close());
  await expect.poll(async () => (await windowsInfo(app)).find((w) => w.title.endsWith('Diagram'))?.visible).toBe(false);
  expect(await docOf(win)).toBeTruthy();
  // View > Panel / Diagram (Cmd+E) from the panel window shows the diagram window again.
  await menuClick(app, 'View', 'Panel / Diagram', 'Panel');
  await expect.poll(async () => (await windowsInfo(app)).find((w) => w.title.endsWith('Diagram'))?.visible).toBe(true);
  // Window > Tile Left and Right puts the panel on the left half and the diagram on the right.
  await app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) if (w.getTitle().startsWith('Add')) w.setBounds({ x: 200, y: 200, width: 500, height: 400 });
  });
  await menuClick(app, 'Window', 'Tile Left and Right', 'Panel');
  const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
  const info = await windowsInfo(app);
  const half = Math.floor(area.width / 2);
  expect(info.find((w) => w.title.endsWith('Panel'))!.bounds).toMatchObject({ x: area.x, width: half });
  expect(info.find((w) => w.title.endsWith('Diagram'))!.bounds).toMatchObject({ x: area.x + half, width: area.width - half });
  // Closing the panel window closes the program and both its windows.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle().endsWith('Panel'))!.close());
  await expect.poll(async () => (await windowsInfo(app)).map((w) => w.title)).toEqual(['LabFlow']);
  expect(await docOf(win)).toBeUndefined();
  await app.close();
});

test('palette at the cursor, click-to-wire, tip strips and Delete in the diagram window; screenshots', async () => {
  const { app, win } = await launch(true);
  await win.evaluate((p) => window.lf.doc.open(p), example);
  const panel = await page(app, '[data-testid=classic-panel]');
  const diagram = await page(app, '[data-testid=classic-diagram]');
  const errors: string[] = [];
  for (const p of [panel, diagram]) p.on('pageerror', (e) => errors.push(e.message));
  await diagram.waitForSelector('.react-flow__node');
  await diagram.waitForTimeout(400);
  await panel.screenshot({ path: `${shots}/classic-panel.png` });
  await diagram.screenshot({ path: `${shots}/classic-diagram.png` });

  // Right-click empty diagram: the node palette opens at the cursor; Math > Multiply lands at the click point.
  await diagram.mouse.click(360, 240, { button: 'right' });
  const pal = diagram.getByTestId('classic-palette');
  await expect(pal).toBeVisible();
  const box = await pal.boundingBox();
  expect(Math.abs(box!.x - 360) + Math.abs(box!.y - 240)).toBeLessThan(8);
  await diagram.screenshot({ path: `${shots}/classic-palette.png` });
  await pal.getByRole('button', { name: 'Math' }).click();
  await pal.locator('.lf-cpal-tile[title="Multiply"]').click();
  await expect(pal).toHaveCount(0);
  const placed = (await docOf(win)).diagram.nodes.find((n: { kind: string }) => n.kind === 'num.mul')!;
  expect(placed).toBeTruthy();
  const nodeBox = await diagram.locator(`.react-flow__node[data-id="${placed.id}"]`).boundingBox();
  expect(Math.abs(nodeBox!.x - 360)).toBeLessThan(12);
  expect(Math.abs(nodeBox!.y - 240)).toBeLessThan(12);

  // The panel window: right-click empty panel opens the control palette there; Slider lands at the click.
  await panel.mouse.click(420, 200, { button: 'right' });
  const cpal = panel.getByTestId('classic-palette');
  await expect(cpal).toBeVisible();
  await panel.screenshot({ path: `${shots}/classic-panel-palette.png` });
  await cpal.getByRole('button', { name: 'Numbers' }).click();
  await cpal.locator('.lf-cpal-tile[title="Slider"]').click();
  const slider = (await docOf(win)).panel.items.find((i: { kind: string }) => i.kind === 'slider')!;
  const canvas = await panel.getByTestId('panel-canvas').boundingBox();
  expect(Math.abs(canvas!.x + slider.x - 420)).toBeLessThan(10);
  expect(Math.abs(canvas!.y + slider.y - 200)).toBeLessThan(10);

  // Tip strip on a port, then click-to-wire: Add's output, then Multiply's first input. One wire, one undo step.
  const out = diagram.locator('.react-flow__node[data-id="add"] .react-flow__handle.source').first();
  // The tiled Classic windows cover the screen, so the real pointer sits over one of them. When another worker's
  // window opens or closes, Chromium sends a mouse move at the real pointer (setIgnoreMouseEvents does not stop it);
  // it lands on the pane and rightly ends the tip. So the hover is repeated until one is left alone; the tip must
  // still show for it.
  await expect(async () => {
    await out.hover();
    await expect(diagram.getByTestId('classic-tip')).toHaveText(/: number/i, { timeout: 2000 });
  }).toPass({ timeout: 20_000 });
  const before = (await docOf(win)).diagram.wires.length;
  await out.click();
  await diagram.locator(`.react-flow__node[data-id="${placed.id}"] .react-flow__handle.target`).first().click();
  await expect.poll(async () => (await docOf(win)).diagram.wires.length).toBe(before + 1);
  const docId = (await win.evaluate(() => window.lf.doc.list()))[0].docId;
  await win.evaluate((id) => window.lf.doc.undo(id), docId);
  await expect.poll(async () => (await docOf(win)).diagram.wires.length).toBe(before);
  expect((await docOf(win)).diagram.nodes.some((n: { kind: string }) => n.kind === 'num.mul')).toBe(true);

  // Delete in the Classic window deletes the selected node.
  await diagram.locator(`.react-flow__node[data-id="${placed.id}"] .lf-node-box`).click();
  await diagram.keyboard.press('Delete');
  await expect.poll(async () => (await docOf(win)).diagram.nodes.some((n: { kind: string }) => n.kind === 'num.mul')).toBe(false);

  // The Tools palette (Shift+right-click) with a fixed tool, then dark screenshots.
  await diagram.keyboard.down('Shift');
  await diagram.mouse.click(600, 120, { button: 'right' });
  await diagram.keyboard.up('Shift');
  await expect(diagram.getByTestId('classic-tools')).toBeVisible();
  await diagram.getByRole('button', { name: 'Wire', exact: true }).click();
  await expect(diagram.getByTestId('classic-diagram')).toHaveClass(/tool-wire/);
  await diagram.screenshot({ path: `${shots}/classic-tools.png` });
  for (const p of [win, panel, diagram]) await p.emulateMedia({ colorScheme: 'dark' });
  await diagram.waitForTimeout(300);
  await diagram.screenshot({ path: `${shots}/classic-tools-dark.png` });
  await diagram.mouse.click(120, 200, { button: 'right' });
  await diagram.getByTestId('classic-palette').getByRole('button', { name: 'Structures' }).click();
  await diagram.screenshot({ path: `${shots}/classic-palette-dark.png` });
  await diagram.keyboard.press('Escape');
  await diagram.screenshot({ path: `${shots}/classic-diagram-dark.png` });
  await panel.screenshot({ path: `${shots}/classic-panel-dark.png` });
  await win.evaluate(() => window.lf.classic!.setLayout('labflow'));
  await expect.poll(async () => (await windowsInfo(app)).length).toBe(1);
  await win.waitForSelector('.react-flow__node');
  await win.screenshot({ path: `${shots}/classic-default-layout-dark.png` });
  expect(errors).toEqual([]);
  await app.close();
});
