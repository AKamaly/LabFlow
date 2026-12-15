// I/O formats e2e: the new nodes are in Quick Add and place on the diagram; Settings > Python checks and saves
// the path; a program with Call Python runs in the real engine with the saved path, and a bad path names itself.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const settingsFile = join(__dirname, '../test-results/e2e-ioformats-settings.json');

async function launch(): Promise<{ app: ElectronApplication; win: Page }> {
  writeFileSync(settingsFile, JSON.stringify({ recentFiles: [] }));
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      LABFLOW_SETTINGS_FILE: settingsFile,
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

/** The local python3, or null (the Python run test is then skipped with the reason). */
function localPython(): string | null {
  for (const cmd of ['python3', '/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3']) {
    try {
      const out = execFileSync(cmd, ['-c', 'import sys; print(sys.version_info[0]); print(sys.executable)'], { encoding: 'utf8', timeout: 8000 });
      const [major, exe] = out.trim().split('\n');
      if (major === '3') return exe;
    } catch { /* next */ }
  }
  return null;
}

test('TDMS, XML, Python and report graph nodes are in Quick Add and place on the diagram', async () => {
  const { app, win } = await launch();
  await menu(app, 'File', 'New Program');
  await win.waitForSelector('[data-testid="diagram"]');
  const box = (await win.getByTestId('diagram').boundingBox())!;
  await win.mouse.move(box.x + 160, box.y + 140);
  const before = await win.locator('.react-flow__node').count();
  await quickAdd(app, win, 'tdms open', 'TDMS Open');
  await quickAdd(app, win, 'tdms write', 'TDMS Write');
  await quickAdd(app, win, 'parse xml', 'Parse XML');
  await quickAdd(app, win, 'query xml', 'Query XML');
  await quickAdd(app, win, 'call python', 'Call Python');
  await quickAdd(app, win, 'report graph', 'Report Graph');
  await expect(win.locator('.react-flow__node')).toHaveCount(before + 6);
  await app.close();
});

test('Settings > Python: Check, a bad path, Save and back to automatic', async () => {
  const { app, win } = await launch();
  await menu(app, 'LabFlow', 'Settings…');
  const section = win.getByTestId('settings-sheet').getByTestId('python-settings');
  await expect(section).toBeVisible();
  const path = section.getByLabel('Python path');
  await expect(path).toHaveValue('');
  await path.fill('/no/such/python3');
  await section.getByRole('button', { name: 'Check' }).click();
  await expect(section.getByRole('alert')).toContainText('Python 3 was not found at "/no/such/python3".');
  await section.getByRole('button', { name: 'Save Path' }).click();
  await expect(section.getByRole('status')).toContainText('Call Python uses /no/such/python3');
  expect(JSON.parse(readFileSync(settingsFile, 'utf8')).pythonPath).toBe('/no/such/python3');
  await path.fill('');
  await section.getByRole('button', { name: 'Save Path' }).click();
  await expect(section.getByRole('status')).toContainText('finds Python 3 itself');
  expect(JSON.parse(readFileSync(settingsFile, 'utf8'))).not.toHaveProperty('pythonPath');
  const py = localPython();
  if (py) {
    await section.getByRole('button', { name: 'Check' }).click();
    await expect(section.getByRole('status')).toContainText('Found Python 3.', { timeout: 15_000 });
  }
  await win.screenshot({ path: 'e2e/screenshots/ioformats-settings-python.png' });
  await app.close();
});

test('a program with Call Python runs with the saved Python path; a bad path is named in the error', async () => {
  const py = localPython();
  test.skip(!py, 'no python3 on this machine');
  const dir = mkdtempSync(join(tmpdir(), 'lf-e2e-py-'));
  writeFileSync(join(dir, 'calc.py'), 'def double(x):\n    return x * 2\n');
  const F64 = { k: 'f64' };
  const item = (id: string, kind: string, type: unknown, value: unknown, y: number) =>
    ({ id, kind, role: 'indicator', label: id, showLabel: true, x: 40, y, w: 240, h: kind === 'errorBox' ? 90 : 32, type, value, props: {} });
  const node = (id: string, kind: string, config: Record<string, unknown>, x: number, y: number) => ({ id, kind, x, y, config });
  let n = 0;
  const wire = (a: string, b: string) => {
    const [fn, fp] = a.split('.');
    const [tn, tp] = b.split('.');
    return { id: `w${++n}`, from: { node: fn, port: fp }, to: { node: tn, port: tp } };
  };
  const doc = {
    format: 'labflow.program', version: 1, id: 'py-e2e', name: 'Python Double', description: '',
    panel: { width: 640, height: 400, items: [item('out', 'numeric', F64, 0, 40), item('err', 'errorBox', { k: 'error' }, { status: false, code: 0, source: '' }, 100)] },
    diagram: {
      nodes: [
        node('mod', 'const', { type: { k: 'path' }, value: join(dir, 'calc.py') }, 20, 20),
        node('fn', 'const', { type: { k: 'string' }, value: 'double' }, 20, 80),
        node('x', 'const', { type: F64, value: 21 }, 20, 140),
        node('call', 'py.call', { args: 1, type: F64 }, 220, 60),
        node('out', 'terminal', { item: 'out' }, 420, 40),
        node('err', 'terminal', { item: 'err' }, 420, 120),
      ],
      wires: [wire('mod.value', 'call.module'), wire('fn.value', 'call.function'), wire('x.value', 'call.a1'),
        wire('call.result', 'out.value'), wire('call.errOut', 'err.value')],
      notes: [],
    },
    connector: { inputs: [], outputs: [] }, icon: { text: 'PY', glyph: 'none' },
  };
  const file = join(dir, 'python-double.lfp');
  writeFileSync(file, JSON.stringify(doc, null, 2));

  const { app, win } = await launch();
  // A bad saved path first: the run's error names it.
  await win.evaluate(() => window.lf.python.set('/no/such/python3'));
  expect(await win.evaluate((p) => window.lf.doc.open(p), file)).toMatchObject({ ok: true });
  await win.waitForSelector('[data-testid="diagram"]');
  await menu(app, 'View', 'Split View');
  const panel = win.getByTestId('panel-canvas');
  await menu(app, 'Run', 'Run');
  await expect(panel).toContainText('Python 3 was not found at "/no/such/python3"', { timeout: 15_000 });
  await expect(win.getByTestId('run-status')).toHaveText('Ready', { timeout: 15_000 });
  // The real path: the function runs in Python and its result reaches the indicator.
  await win.evaluate((p) => window.lf.python.set(p), py!);
  await menu(app, 'Run', 'Run');
  const out = panel.getByLabel('out', { exact: true });
  await expect.poll(async () => Number(await out.inputValue()), { timeout: 20_000 }).toBe(42);
  await expect(win.getByTestId('run-status')).toHaveText('Ready', { timeout: 15_000 });
  await win.screenshot({ path: 'e2e/screenshots/ioformats-python-run.png' });
  await app.close();
});
