// Robustness e2e, in the real app and engine process:
// - Stop ends a run whose node blocks the engine (a runaway pattern match), the app stays usable.
// - A program that fills the engine's (small, test-only) heap ends with "The program ran out of memory" and the
//   engine restarts.
// - The log folder holds a log; Help > Copy Diagnostics puts version, system and the log tail on the clipboard.
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const dirs: string[] = [];
const tmp = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};
test.afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

async function launch(env: Record<string, string> = {}): Promise<{ app: ElectronApplication; win: Page; logDir: string }> {
  const logDir = tmp('lf-e2e-logs-');
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      LABFLOW_SETTINGS_FILE: join(__dirname, '../test-results/e2e-settings.json'),
      LABFLOW_RECOVERY_DIR: tmp('lf-e2e-recovery-'),
      LABFLOW_TEST_DONT_SAVE: '1',
      LABFLOW_LOG_DIR: logDir,
      ...env,
    },
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.lf-app');
  return { app, win, logDir };
}

async function menu(app: ElectronApplication, top: string, label: string): Promise<void> {
  await app.evaluate(({ Menu, BrowserWindow }, [tp, l]) => {
    const m = Menu.getApplicationMenu()!.items.find((i) => i.label === tp)!.submenu!.items.find((i) => i.label === l)!;
    m.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
  }, [top, label]);
}

/**
 * Opens the For Loop example and runs it on the (restarted) engine: Total must read 55. Run > Run acts on the
 * renderer's active program, so it waits for the example's tab first; under load the open reaches the renderer
 * later than the call returns, and Run would otherwise start the previous program again. The engine was just
 * restarted, so the result gets a longer wait.
 */
async function runSumToN(app: ElectronApplication, win: Page): Promise<void> {
  expect(await open(win, join(__dirname, '../examples/for-loop-sum.lfp'))).toMatchObject({ ok: true });
  await expect(win.locator('.lf-tab.active .lf-tab-name')).toHaveText('Sum To N');
  await menu(app, 'Run', 'Run');
  await menu(app, 'View', 'Split View');   // the panel shows the indicator
  const total = win.getByTestId('panel-canvas').getByLabel('Total', { exact: true });
  await expect.poll(async () => Number(await total.inputValue()), { timeout: 20_000 }).toBe(55);
}

const running = (app: ElectronApplication) => app.evaluate(() => (globalThis as { __lfRunning?: () => string[] }).__lfRunning?.() ?? ['no hook']);
const open = (win: Page, file: string) => win.evaluate((p) => window.lf.doc.open(p), file);

/** A one-node program: a constant text into Match Pattern with a pattern that backtracks for minutes. */
function stuckProgram(): string {
  const doc = {
    format: 'labflow.program', version: 1, id: 'robust-stuck', name: 'Stuck Match', description: '',
    panel: { width: 400, height: 300, items: [] },
    diagram: {
      nodes: [
        { id: 'txt', kind: 'const', x: 40, y: 40, config: { type: { k: 'string' }, value: `${'a'.repeat(40)}!` } },
        { id: 'm', kind: 'str.match', x: 240, y: 40, config: { pattern: '^(a+)+$' } },
      ],
      wires: [{ id: 'w1', from: { node: 'txt', port: 'value' }, to: { node: 'm', port: 'text' } }],
      notes: [],
    },
    connector: { inputs: [], outputs: [] }, icon: { text: 'Stuck', glyph: 'none' },
  };
  const file = join(tmp('lf-e2e-stuck-'), 'stuck.lfp');
  writeFileSync(file, JSON.stringify(doc));
  return file;
}

/** A For Loop that stores 2,000 lists of 100,000 numbers (1.6 GB): far past a small test heap. */
function hungryProgram(): string {
  const doc = {
    format: 'labflow.program', version: 1, id: 'robust-hungry', name: 'Hungry', description: '',
    panel: { width: 400, height: 300, items: [] },
    diagram: {
      nodes: [
        { id: 'n', kind: 'const', x: 20, y: 20, config: { type: { k: 'i32' }, value: 2000 } },
        {
          id: 'L', kind: 'loop.for', x: 120, y: 20, w: 360, h: 200,
          config: { tunnels: [{ id: 'v', dir: 'out', mode: 'index' }], shifts: [] },
          frames: [{ id: 'f0', diagram: {
            nodes: [
              { id: 'one', kind: 'const', x: 20, y: 20, config: { type: { k: 'f64' }, value: 1 } },
              { id: 'size', kind: 'const', x: 20, y: 80, config: { type: { k: 'i32' }, value: 100_000 } },
              { id: 'init', kind: 'arr.init', x: 140, y: 40, config: {} },
            ],
            wires: [
              { id: 'w1', from: { node: 'one', port: 'value' }, to: { node: 'init', port: 'element' } },
              { id: 'w2', from: { node: 'size', port: 'value' }, to: { node: 'init', port: 'size' } },
              { id: 'w3', from: { node: 'init', port: 'arr' }, to: { node: '@out', port: 'tun:v' } },
            ],
            notes: [],
          } }],
        },
        { id: 'len', kind: 'arr.length', x: 520, y: 40, config: {} },
      ],
      wires: [
        { id: 'w1', from: { node: 'n', port: 'value' }, to: { node: 'L', port: 'count' } },
        { id: 'w2', from: { node: 'L', port: 'tun:v' }, to: { node: 'len', port: 'arr' } },
      ],
      notes: [],
    },
    connector: { inputs: [], outputs: [] }, icon: { text: 'Hungry', glyph: 'none' },
  };
  const file = join(tmp('lf-e2e-hungry-'), 'hungry.lfp');
  writeFileSync(file, JSON.stringify(doc));
  return file;
}

test('Stop ends a run whose node blocks the engine, and the next run works', async () => {
  const { app, win, logDir } = await launch();
  expect(await open(win, stuckProgram())).toMatchObject({ ok: true });
  await menu(app, 'Run', 'Run');
  await expect.poll(() => running(app)).toHaveLength(1);
  await win.waitForTimeout(500);   // the match is now spinning inside one node
  const t0 = Date.now();
  await menu(app, 'Run', 'Abort');
  await expect.poll(() => running(app), { timeout: 8000 }).toEqual([]);
  expect(Date.now() - t0).toBeLessThan(6000);
  await expect(win.getByTestId('run-status')).toHaveText('Aborted');
  await expect(win.locator('.lf-toast').filter({ hasText: 'did not stop within a few seconds' })).toBeVisible();
  await win.screenshot({ path: 'e2e/screenshots/robust-stop-forced.png' });

  // The fresh engine runs the next program.
  await runSumToN(app, win);

  // The forced stop is in the log.
  const log = readFileSync(join(logDir, readdirSync(logDir).find((f) => f.endsWith('.log'))!), 'utf8');
  expect(log).toMatch(/did not stop when asked \(it did not answer\), so the run engine was restarted/);
  await app.close();
});

test('a program that runs the engine out of memory says so, and the engine restarts', async () => {
  const { app, win, logDir } = await launch({ LABFLOW_ENGINE_HEAP_MB: '96' });
  expect(await open(win, hungryProgram())).toMatchObject({ ok: true });
  test.setTimeout(120_000);
  await menu(app, 'Run', 'Run');
  // The menu click reaches main through the renderer, so the run is not in main's list yet when it returns: wait for
  // it to start, or "no runs" below would be true before the run began. Filling the heap takes seconds (about 6 s on
  // an idle Mac, longer under load), so the message gets a long wait of its own.
  await expect.poll(() => running(app)).toHaveLength(1);
  await expect(win.locator('.lf-toast').filter({ hasText: 'The program ran out of memory' })).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => running(app), { timeout: 10_000 }).toEqual([]);
  await expect(win.getByTestId('run-status')).toHaveText('Last run failed');
  await win.screenshot({ path: 'e2e/screenshots/robust-oom.png' });

  await runSumToN(app, win);

  const log = readFileSync(join(logDir, 'labflow.log'), 'utf8');
  expect(log).toContain('Run engine heap cap: 96 MB.');
  expect(log).toContain('Run engine ran out of memory');
  await app.close();
});

test('the log folder holds a log, and Copy Diagnostics fills the clipboard without the user\'s details', async () => {
  const { app, win, logDir } = await launch();
  const before = await app.evaluate(({ clipboard }) => clipboard.readText());
  const logsPath = await app.evaluate(({ app: a }) => a.getPath('logs'));
  expect(realpathSync(logsPath)).toBe(realpathSync(logDir));
  // A renderer error reaches the log.
  await win.evaluate(() => console.error('robust e2e renderer error for user@example.com'));
  await expect.poll(() => {
    try {
      return readFileSync(join(logDir, 'labflow.log'), 'utf8');
    } catch {
      return '';
    }
  }).toContain('[renderer] robust e2e renderer error for <email>');
  const labels = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.find((i) => i.label === 'Help')!.submenu!.items.map((i) => i.label));
  expect(labels).toEqual(expect.arrayContaining(['Show Log Folder', 'Copy Diagnostics', 'Report a Bug…']));
  await menu(app, 'Help', 'Copy Diagnostics');
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toContain('LabFlow diagnostics');
  const text = await app.evaluate(({ clipboard }) => clipboard.readText());
  expect(text).toMatch(/^LabFlow: \d+\.\d+\.\d+/m);
  expect(text).toMatch(/^Electron: /m);
  expect(text).toMatch(/^Architecture: /m);
  expect(text).toContain('Recent log');
  expect(text).toContain('<email>');
  expect(text).not.toContain('user@example.com');
  expect(text).not.toContain(await app.evaluate(({ app: a }) => a.getPath('home')));
  await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), before);   // give the user's clipboard back
  await app.close();
});
