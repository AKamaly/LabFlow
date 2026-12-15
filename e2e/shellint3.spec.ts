// Shell integration 3 e2e: an Event Structure dropped on a diagram, and a program whose event structure handles a
// button click (run, click, the indicator changes); a class file in the Class Editor with a new method; a program
// from a template, run to the end; Settings with the LabVIEW bridge section; screenshots light and dark.
import { mkdtempSync, writeFileSync } from 'node:fs';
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

const F64 = { k: 'f64' };
const BOOL = { k: 'bool' };
const item = (id: string, kind: string, role: 'control' | 'indicator', type: unknown, value: unknown, x: number, y: number, props: Record<string, unknown> = {}) =>
  ({ id, kind, role, label: id, showLabel: true, x, y, w: 120, h: 32, type, value, props });
const node = (id: string, kind: string, config: Record<string, unknown>, x = 0, y = 0, extra: Record<string, unknown> = {}) => ({ id, kind, x, y, config, ...extra });
let seq = 0;
const wire = (from: string, to: string) => {
  const s = (x: string) => ({ node: x.slice(0, x.indexOf('.')), port: x.slice(x.indexOf('.') + 1) });
  return { id: `w${++seq}`, from: s(from), to: s(to) };
};

/** A While loop around an event structure: `go` adds one to `count`, `quit` stops the loop. */
function clickCounter(): unknown {
  const tun = (id: string, dir: 'in' | 'out') => ({ id, dir, mode: 'value' });
  const event = node('E', 'event', { tunnels: [tun('stop', 'out'), tun('n', 'in'), tun('n2', 'out')] }, 40, 40, {
    w: 360, h: 200,
    frames: [
      { id: 'f0', events: [{ source: 'go', type: 'valueChange' }], diagram: {
        nodes: [node('s0', 'const', { type: BOOL, value: false }, 20, 20), node('inc', 'num.inc', {}, 120, 60), node('go', 'terminal', { item: 'go' }, 20, 100),
          node('count', 'terminal', { item: 'count' }, 240, 100)],
        wires: [wire('s0.value', '@out.tun:stop'), wire('@in.tun:n', 'inc.x'), wire('inc.value', '@out.tun:n2'), wire('inc.value', 'count.value')], notes: [] } },
      { id: 'f1', events: [{ source: 'quit', type: 'valueChange' }], diagram: {
        nodes: [node('s1', 'const', { type: BOOL, value: true }, 20, 20), node('quit', 'terminal', { item: 'quit' }, 20, 100)],
        wires: [wire('s1.value', '@out.tun:stop'), wire('@in.tun:n', '@out.tun:n2')], notes: [] } },
    ],
  });
  const loop = node('L', 'loop.while', { tunnels: [], shifts: [{ id: 'n', type: F64 }], stopWhen: 'true' }, 160, 40, {
    w: 480, h: 300,
    frames: [{ id: 'f0', diagram: { nodes: [event], wires: [wire('@in.sr:n', 'E.tun:n'), wire('E.tun:n2', '@out.sr:n'), wire('E.tun:stop', '@out.stop')], notes: [] } }],
  });
  return {
    format: 'labflow.program', version: 1, id: 'click-counter', name: 'Click Counter', description: 'Counts clicks with an event structure.',
    panel: { width: 640, height: 400, items: [
      item('go', 'button', 'control', BOOL, false, 16, 16, { mechanical: 'latch' }),
      item('quit', 'button', 'control', BOOL, false, 160, 16, { mechanical: 'latch' }),
      item('count', 'numeric', 'indicator', F64, 0, 16, 80),
    ] },
    diagram: { nodes: [node('z', 'const', { type: F64, value: 0 }, 20, 60), loop], wires: [wire('z.value', 'L.sr:n')], notes: [] },
    connector: { inputs: [], outputs: [] }, icon: { text: 'EV', glyph: 'none' },
  };
}

test('an Event Structure drops on the diagram; a button click frame runs and the indicator changes', async () => {
  const { app, win } = await launch();
  expect(await win.evaluate(() => window.lf.doc.create())).toMatchObject({ ok: true });
  await win.waitForSelector('[data-testid="diagram"]');
  const box = (await win.getByTestId('diagram').boundingBox())!;
  await win.mouse.click(box.x + box.width / 3, box.y + box.height / 3, { button: 'right' });
  await win.getByRole('menuitem', { name: 'Add Event Structure' }).click();
  await expect(win.locator('.lf-structure.kind-event')).toBeVisible();
  await expect(win.locator('.lf-structure.kind-event .lf-border-port.timeout')).toBeVisible();

  const dir = mkdtempSync(join(tmpdir(), 'lf-e2e-event-'));
  const file = join(dir, 'click-counter.lfp');
  writeFileSync(file, JSON.stringify(clickCounter(), null, 2));
  expect(await win.evaluate((p) => window.lf.doc.open(p), file)).toMatchObject({ ok: true });
  await expect(win.locator('.lf-structure.kind-event')).toBeVisible();
  await expect(win.getByTestId('run-status')).toHaveText('Ready', { timeout: 10_000 });
  await menu(app, 'View', 'Split View');
  const panel = win.getByTestId('panel-canvas');
  const count = panel.getByLabel('count', { exact: true });
  await menu(app, 'Run', 'Run');
  await expect(win.getByTestId('run-status')).not.toHaveText('Ready', { timeout: 10_000 });
  await panel.getByRole('button', { name: 'go' }).click();
  await expect.poll(async () => Number(await count.inputValue()), { timeout: 10_000 }).toBe(1);
  await panel.getByRole('button', { name: 'go' }).click();
  await expect.poll(async () => Number(await count.inputValue()), { timeout: 10_000 }).toBe(2);
  await win.screenshot({ path: 'e2e/screenshots/shellint3-event.png' });
  await panel.getByRole('button', { name: 'quit' }).click();
  await expect(win.getByTestId('run-status')).toHaveText('Ready', { timeout: 10_000 });
  await app.close();
});

test('a class file opens in the Class Editor and New Method opens the method program', async () => {
  const { app, win } = await launch();
  const dir = mkdtempSync(join(tmpdir(), 'lf-e2e-class-'));
  const file = join(dir, 'Shape.lfclass');
  writeFileSync(file, JSON.stringify({ format: 'labflow.class', version: 1, name: 'Shape', parent: null,
    fields: [{ name: 'side', type: { k: 'f64' }, private: true }], methods: [] }, null, 2));
  expect(await win.evaluate((p) => window.lf.doc.open(p), file)).toMatchObject({ ok: true, value: null });
  const sheet = win.getByTestId('class-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('.lf-sheet-title')).toHaveText('Shape.lfclass');
  await expect(sheet.locator('input[value="side"]')).toBeVisible();
  await sheet.getByRole('button', { name: 'New Method' }).click();
  await sheet.getByRole('textbox').last().fill('Area');
  await sheet.getByRole('button', { name: 'Create' }).click();
  await expect(win.locator('.lf-tab', { hasText: 'Shape.Area' })).toBeVisible({ timeout: 10_000 });
  await expect(sheet).toBeHidden();
  // Opened again from File > Open, the class lists the new method.
  expect(await win.evaluate((p) => window.lf.doc.open(p), file)).toMatchObject({ ok: true, value: null });
  await expect(sheet.getByRole('button', { name: 'Area', exact: true })).toBeVisible();
  await win.emulateMedia({ colorScheme: 'light' });
  await win.screenshot({ path: 'e2e/screenshots/shellint3-class.png' });
  await win.emulateMedia({ colorScheme: 'dark' });
  await win.waitForTimeout(300);
  await win.screenshot({ path: 'e2e/screenshots/shellint3-class-dark.png' });
  await win.emulateMedia({ colorScheme: 'light' });
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();
  await app.close();
});

test('New from Template makes a project, opens its main program and runs it; Settings shows the bridge section', async () => {
  const { app, win } = await launch();
  await menu(app, 'File', 'New from Template…');
  const dlg = win.getByTestId('template-dialog');
  await expect(dlg).toBeVisible();
  await dlg.getByTestId('template-state-machine').click();
  await dlg.getByLabel('Project name').fill('Bench SM');
  const folder = join(mkdtempSync(join(tmpdir(), 'lf-e2e-tpl-')), 'Bench SM');
  await dlg.getByLabel('Folder').fill(folder);
  await win.screenshot({ path: 'e2e/screenshots/shellint3-template.png' });
  await dlg.getByRole('button', { name: 'Create' }).click();
  await expect(dlg).toBeHidden();
  await expect(win.locator('.lf-tab', { hasText: 'Bench SM' })).toBeVisible({ timeout: 10_000 });
  expect(await win.evaluate(async () => (await window.lf.doc.list()).map((d) => d.path))).toEqual([join(folder, 'Main.lfp')]);
  await expect(win.getByTestId('run-status')).toHaveText('Ready', { timeout: 10_000 });
  await menu(app, 'View', 'Split View');
  await menu(app, 'Run', 'Run');
  const state = win.getByTestId('panel-canvas').getByLabel('Last state', { exact: true });
  await expect.poll(async () => (await state.locator('option:checked').textContent()) ?? '', { timeout: 15_000 }).toBe('Stop');
  await expect(win.getByTestId('run-status')).toHaveText('Ready', { timeout: 15_000 });

  await menu(app, 'LabFlow', 'Settings…');
  const settings = win.getByTestId('settings-sheet');
  await expect(settings).toBeVisible();
  await expect(settings.getByTestId('bridge-tokens')).toContainText('No bridge tokens saved.');
  await settings.getByLabel('Bridge address').fill('no-port-here');
  await settings.getByLabel('Bridge token').fill('secret-token');
  await settings.getByRole('button', { name: 'Save Token' }).click();
  await expect(settings.getByRole('alert')).toContainText('host:port');
  // Minor 12 (fix wave): a failed save keeps the pasted token so the user can fix the address.
  await expect(settings.getByLabel('Bridge token')).toHaveValue('secret-token');
  await win.screenshot({ path: 'e2e/screenshots/shellint3-settings.png' });
  await settings.getByRole('button', { name: 'Close' }).click();
  await expect(settings).toBeHidden();
  await app.close();
});
