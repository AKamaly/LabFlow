// Panel lists e2e: a tab control with a numeric on its second page, a ring, a listbox and a multicolumn listbox are
// placed from the Control Palette, set by hand, read and written by a running program, saved and reopened.
// A second test checks that anchored items follow the window during a run.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';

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

type Item = { id: string; kind: string; role: string; label: string; x: number; y: number; w: number; h: number; type: unknown; value: unknown; props: Record<string, unknown> };
type Doc = { panel: { width: number; height: number; items: Item[]; resize?: string }; diagram: { nodes: { id: string; kind: string; config: Record<string, unknown> }[] } };

const EMPTY = {
  format: 'labflow.program', version: 1, id: 'e2e-lists', name: 'Lists', description: '',
  panel: { width: 800, height: 560, items: [] }, diagram: { nodes: [], wires: [], notes: [] },
  connector: { inputs: [], outputs: [] }, icon: { text: 'Lists', glyph: 'none' },
};

const open = async (win: Page, path: string): Promise<string> => {
  const r = await win.evaluate((p) => window.lf.doc.open(p), path);
  expect(r).toMatchObject({ ok: true });
  return (r as { value: string }).value;
};
const apply = async (win: Page, docId: string, ops: unknown[], label: string) =>
  expect(await win.evaluate(([id, o, l]) => window.lf.doc.apply(id as string, o as never, l as string), [docId, ops, label] as const)).toMatchObject({ ok: true });
const save = async (win: Page, docId: string) => expect(await win.evaluate((id) => window.lf.doc.save(id), docId)).toMatchObject({ ok: true });
const readDoc = (path: string): Doc => JSON.parse(readFileSync(path, 'utf8')) as Doc;

/**
 * Drags a Control Palette entry onto the panel canvas at (x, y) in panel coordinates, then waits for exactly one new
 * item: the drop is applied through main, so it lands a moment after the drag returns. Under parallel load the
 * synthetic drag sometimes never starts (the page sees mousedown, mousemove and mouseup but no dragstart, so nothing
 * is dropped); only then is the drag made again. A late first drop plus a second one would make two items and fail.
 */
async function place(win: Page, title: string, x: number, y: number): Promise<void> {
  const canvas = win.getByTestId('panel-canvas');
  const items = canvas.locator('.lf-item');
  const before = await items.count();
  await expect(async () => {
    if ((await items.count()) === before) {
      await win.getByTestId('control-palette').getByText(title, { exact: true }).dragTo(canvas, { targetPosition: { x, y } });
    }
    await expect(items).toHaveCount(before + 1, { timeout: 3000 });
  }).toPass({ timeout: 20_000 });
}
const itemOf = (win: Page, kind: string): Locator => win.locator(`.lf-item[data-kind="${kind}"]`);
const wire = (id: string, from: string, fromPort: string, to: string, toPort: string) =>
  ({ op: 'connect', frame: '', wire: { id, from: { node: from, port: fromPort }, to: { node: to, port: toPort } } });
const node = (id: string, kind: string, config: Record<string, unknown>, x = 300, y = 300) =>
  ({ op: 'addNode', frame: '', node: { id, kind, x, y, config } });
const indicator = (id: string, label: string, type: unknown, y: number) => ({
  op: 'addPanelItem',
  item: { id, kind: 'numeric', role: 'indicator', label, showLabel: true, x: 600, y, w: 96, h: 28, type, value: 0, props: { format: '%g' } },
  terminal: { id: `t-${id}`, kind: 'terminal', x: 700, y, config: { item: id } },
});

const PAGES = { k: 'enum', items: ['Setup', 'Measure', 'Results'] };
const ROWS = { k: 'array', of: { k: 'array', of: { k: 'string' } } };

test('tab control, ring, listbox and multicolumn listbox: place, run, save and reopen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lf-e2e-panel-'));
  const path = join(dir, 'lists.lfp');
  writeFileSync(path, JSON.stringify(EMPTY));
  const { app, win } = await launch();
  let docId = await open(win, path);
  await menu(app, 'View', 'Panel / Diagram');
  await expect(win.getByTestId('panel-canvas')).toBeVisible();
  await menu(app, 'View', 'Control Palette');
  await expect(win.getByTestId('control-palette')).toBeVisible();

  // A tab control, then its second page, then a numeric dropped onto that page.
  await place(win, 'Tab Control', 40, 40);
  const tab = itemOf(win, 'tab');
  await expect(tab).toHaveCount(1);
  await tab.getByRole('tab', { name: 'Page 2' }).click();
  await expect(tab.getByRole('tab', { name: 'Page 2' })).toHaveAttribute('aria-selected', 'true');
  await place(win, 'Numeric Control', 100, 140);
  await place(win, 'Ring', 456, 48);
  await place(win, 'Listbox', 456, 120);
  await place(win, 'Multicolumn Listbox Indicator', 40, 320);
  let numeric = itemOf(win, 'numeric');
  await expect(numeric).toBeVisible();
  // The numeric sits on page 2: page 1 hides it.
  await tab.getByRole('tab', { name: 'Page 1' }).click();
  await expect(numeric).toBeHidden();
  await tab.getByRole('tab', { name: 'Page 2' }).click();
  await expect(numeric).toBeVisible();

  // What the palette placed is in the file, the numeric on the tab control's page 2 (index 1).
  await save(win, docId);
  let doc = readDoc(path);
  const by = (kind: string) => doc.panel.items.find((i) => i.kind === kind)!;
  const termOf = (itemId: string) => doc.diagram.nodes.find((n) => n.kind === 'terminal' && n.config['item'] === itemId)!.id;
  const [tabItem, numItem, ringItem, lbItem, mcItem] = ['tab', 'numeric', 'ring', 'listbox', 'multicolumnListbox'].map(by);
  expect(numItem.props).toMatchObject({ parent: tabItem.id, page: 1 });
  expect(mcItem.role).toBe('indicator');
  numeric = win.locator(`.lf-item[data-id="${numItem.id}"]`);

  // Captions and ring numbers (as the Inspector would set them), three output indicators, and the program:
  // ring -> Ring out, numeric -> Numeric out, listbox -> Row out, the tab control goes to "Results", the multicolumn
  // listbox gets two rows and its second row selected, and a 2.5 s wait keeps the run open to look at it.
  await apply(win, docId, [
    { op: 'updatePanelItem', id: tabItem.id, patch: { type: PAGES, value: 1, props: { items: PAGES.items } } },
    { op: 'updatePanelItem', id: ringItem.id, patch: { value: 10, props: { items: ['Low', 'Mid', 'High'], values: [10, 20, 30] } } },
    indicator('ringOut', 'Ring out', { k: 'i32' }, 400), indicator('numOut', 'Numeric out', { k: 'f64' }, 440),
    indicator('lbOut', 'Row out', { k: 'i32' }, 480),
    node('page', 'const', { type: PAGES, value: 2 }), node('wr', 'panel.write', { item: tabItem.id }),
    node('rows', 'const', { type: ROWS, value: [['PSU', '5.0'], ['DMM', '4.98']] }),
    node('pp', 'panel.prop', { item: mcItem.id, props: [{ name: 'items', dir: 'set' }] }),
    node('one', 'const', { type: { k: 'i32' }, value: 1 }),
    node('ms', 'const', { type: { k: 'f64' }, value: 2500 }), node('wait', 'time.wait', {}),
    wire('w1', termOf(ringItem.id), 'value', 't-ringOut', 'value'),
    wire('w2', termOf(numItem.id), 'value', 't-numOut', 'value'),
    wire('w3', termOf(lbItem.id), 'value', 't-lbOut', 'value'),
    wire('w4', 'page', 'value', 'wr', 'value'),
    wire('w5', 'rows', 'value', 'pp', 'items'),
    wire('w6', 'one', 'value', termOf(mcItem.id), 'value'),
    wire('w7', 'ms', 'value', 'wait', 'ms'),
  ], 'Build the test program');
  await expect(win.getByTestId('run-status')).toHaveText('Ready');

  // Set the controls by hand: High on the ring, the third row of the listbox, 7 in the numeric on page 2.
  await expect(tab.getByRole('tab', { name: 'Measure' })).toHaveAttribute('aria-selected', 'true');
  await itemOf(win, 'ring').getByRole('combobox').selectOption({ label: 'High' });
  await itemOf(win, 'listbox').getByRole('option', { name: 'Item 3' }).click();
  await expect(itemOf(win, 'listbox').getByRole('option', { name: 'Item 3' })).toHaveAttribute('aria-selected', 'true');
  const num = numeric.getByRole('textbox');
  await num.click();
  await num.fill('7');
  await num.press('Enter');

  await menu(app, 'Run', 'Run');
  const out = (id: string) => win.locator(`.lf-item[data-id="${id}"] input`);
  await expect.poll(async () => out('ringOut').inputValue(), { timeout: 10_000 }).toBe('30');
  await expect(out('numOut')).toHaveValue('7');
  await expect(out('lbOut')).toHaveValue('2');
  // The program picked the "Results" page, which hides the numeric, and filled the multicolumn listbox.
  await expect(tab.getByRole('tab', { name: 'Results' })).toHaveAttribute('aria-selected', 'true');
  await expect(numeric).toBeHidden();
  const mc = itemOf(win, 'multicolumnListbox');
  await expect(mc.getByRole('option', { name: 'PSU, 5.0' })).toBeVisible();
  await expect(mc.getByRole('option', { name: 'DMM, 4.98' })).toHaveAttribute('aria-selected', 'true');
  await win.screenshot({ path: 'e2e/screenshots/panel-lists-run.png' });
  await expect(win.getByTestId('run-status')).toHaveText('Ready', { timeout: 10_000 });

  // Save, close, reopen: every kind, caption, ring number and page placement comes back, and it runs again.
  await save(win, docId);
  doc = readDoc(path);
  expect(by('tab')).toMatchObject({ type: PAGES, props: { items: PAGES.items } });
  expect(by('ring').props).toMatchObject({ items: ['Low', 'Mid', 'High'], values: [10, 20, 30] });
  expect(doc.panel.items.find((i) => i.id === numItem.id)!.props).toMatchObject({ parent: tabItem.id, page: 1 });
  expect(by('multicolumnListbox').props).toMatchObject({ headers: ['Column 1', 'Column 2'], showHeader: true });
  expect(await win.evaluate((id) => window.lf.doc.close(id), docId)).toMatchObject({ ok: true });
  docId = await open(win, path);
  await menu(app, 'View', 'Panel / Diagram');
  const tab2 = itemOf(win, 'tab');
  await expect(tab2.getByRole('tab', { name: 'Results' })).toBeVisible();
  await expect(itemOf(win, 'ring').getByRole('combobox')).toHaveValue('0');   // the saved value 10 is "Low"
  await expect(itemOf(win, 'listbox').getByRole('option')).toHaveCount(3);
  await tab2.getByRole('tab', { name: 'Measure' }).click();
  await expect(numeric).toBeVisible();
  await tab2.getByRole('tab', { name: 'Setup' }).click();
  await expect(numeric).toBeHidden();
  await menu(app, 'Run', 'Run');
  await expect.poll(async () => out('ringOut').inputValue(), { timeout: 10_000 }).toBe('10');
  await expect(itemOf(win, 'multicolumnListbox').getByRole('option', { name: 'DMM, 4.98' })).toHaveAttribute('aria-selected', 'true');
  await menu(app, 'Run', 'Abort');
  await expect(win.getByTestId('run-status')).toHaveText('Aborted', { timeout: 10_000 });
  await app.close();
});

test('anchored items follow the window during a run', async () => {
  // The counting loop runs long enough to resize the window while it runs.
  const doc = JSON.parse(readFileSync(join(__dirname, '../examples/while-until-limit.lfp'), 'utf8')) as Doc;
  doc.panel.items.find((i) => i.id === 'limit')!.value = 2_000_000_000;
  doc.panel.items.find((i) => i.id === 'count')!.props = { anchorX: 'right' };
  const dir = mkdtempSync(join(tmpdir(), 'lf-e2e-resize-'));
  const path = join(dir, 'count.lfp');
  writeFileSync(path, JSON.stringify(doc));
  const { app, win } = await launch();
  const docId = await open(win, path);
  await menu(app, 'View', 'Panel / Diagram');
  // Choose the mode on the panel toolbar.
  await win.getByRole('combobox', { name: 'On window resize' }).selectOption('anchor');
  await save(win, docId);
  expect(readDoc(path).panel.resize).toBe('anchor');

  const count = win.locator('.lf-item[data-id="count"]');
  const limit = win.locator('.lf-item[data-id="limit"]');
  const canvas = win.getByTestId('panel-canvas');
  const x = async (l: Locator) => (await l.boundingBox())!.x;
  const gap = async () => Math.round((await x(count)) - (await x(limit)));
  // The room the panel has during a run (the canvas border is 1 px each side), and where a right anchor puts Count.
  const room = async () => Math.round((await canvas.boundingBox())!.width - 2);
  const anchoredGap = (w: number) => Math.max(-40, w - 800);   // drawn 800 wide, both items at x = 40
  expect(await gap()).toBe(0);
  await menu(app, 'Run', 'Run');
  await expect(win.getByTestId('run-status')).not.toHaveText('Ready');
  await expect.poll(async () => (await gap()) - anchoredGap(await room())).toBe(0);
  const before = await room();
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    const [cw, ch] = w.getSize();
    w.setSize(cw + 160, ch);
  });
  await expect.poll(room).toBeGreaterThan(before);
  await expect.poll(async () => (await gap()) - anchoredGap(await room())).toBe(0);
  await win.screenshot({ path: 'e2e/screenshots/panel-resize-run.png' });
  await menu(app, 'Run', 'Abort');
  await expect(win.getByTestId('run-status')).toHaveText('Aborted', { timeout: 10_000 });
  // Editing again: the drawn layout is back.
  await expect.poll(gap).toBe(0);
  await app.close();
});
