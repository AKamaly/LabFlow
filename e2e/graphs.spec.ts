// Graphs e2e: a program feeds a multi-plot graph, an intensity graph and a fast chart in the real engine.
// Checks that each one draws (canvas pixels, not just the element), the legend lists the plots by name, the colour
// scale shows its range, the UI keeps animating while a ~1 kHz stream comes in, cursors read out, and the right-click
// menu copies a PNG to the clipboard.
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
  await app.evaluate(({ Menu, BrowserWindow }, [tp, l]) => {
    const m = Menu.getApplicationMenu()!.items.find((i) => i.label === tp)!.submenu!.items.find((i) => i.label === l)!;
    m.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
  }, [top, label]);
}

const F64 = { k: 'f64' };
const A = (of: unknown) => ({ k: 'array', of });

function graphsProgram(): unknown {
  const n = 60;
  const sine = Array.from({ length: n }, (_, k) => Math.sin((2 * Math.PI * k) / 30));
  const cosine = Array.from({ length: n }, (_, k) => Math.cos((2 * Math.PI * k) / 30));
  const ramp = Array.from({ length: n }, (_, k) => k / n - 0.5);
  const matrix = Array.from({ length: 24 }, (_, i) => Array.from({ length: 16 }, (_, j) => i * j));
  const item = (id: string, kind: string, type: unknown, x: number, y: number, props: Record<string, unknown> = {}) =>
    ({ id, kind, role: 'indicator', label: id === 'mp' ? 'Signals' : id === 'ig' ? 'Heat' : 'Stream', showLabel: true, x, y, w: 380, h: 220, type, value: null, props });
  const term = (id: string) => ({ id: `t-${id}`, kind: 'terminal', x: 400, y: 40, config: { item: id } });
  return {
    format: 'labflow.program', version: 1, id: 'e2e-graphs', name: 'Graphs', description: 'Graphs e2e.',
    panel: { width: 820, height: 520, items: [
      item('mp', 'graph', A(A(F64)), 16, 24, { plots: [{ name: 'Sine' }, { name: 'Cosine' }] }),
      item('ig', 'intensityGraph', A(A(F64)), 420, 24, { zAxis: { label: 'Power', unit: 'W' } }),
      item('st', 'chart', F64, 16, 272, { history: 5000 }),
    ] },
    diagram: {
      nodes: [
        { id: 'c-mp', kind: 'const', x: 40, y: 40, config: { type: A(A(F64)), value: [sine, cosine, ramp] } },
        { id: 'c-ig', kind: 'const', x: 40, y: 120, config: { type: A(A(F64)), value: matrix } },
        { id: 'c-n', kind: 'const', x: 40, y: 200, config: { type: { k: 'i32' }, value: 1500 } },
        term('mp'), term('ig'),
        { id: 'L', kind: 'loop.for', x: 200, y: 200, w: 300, h: 160, config: { tunnels: [], shifts: [] }, frames: [{ id: 'f0', diagram: {
          nodes: [
            { id: 'one', kind: 'const', x: 20, y: 20, config: { type: F64, value: 1 } },
            { id: 'w', kind: 'time.wait', x: 100, y: 20, config: {} },
            { id: 't-st', kind: 'terminal', x: 160, y: 80, config: { item: 'st' } },
          ],
          wires: [{ id: 'fw1', from: { node: 'one', port: 'value' }, to: { node: 'w', port: 'ms' } },
            { id: 'fw2', from: { node: '@in', port: 'i' }, to: { node: 't-st', port: 'value' } }],
          notes: [],
        } }] },
      ],
      wires: [
        { id: 'w1', from: { node: 'c-mp', port: 'value' }, to: { node: 't-mp', port: 'value' } },
        { id: 'w2', from: { node: 'c-ig', port: 'value' }, to: { node: 't-ig', port: 'value' } },
        { id: 'w3', from: { node: 'c-n', port: 'value' }, to: { node: 'L', port: 'count' } },
      ],
      notes: [],
    },
    connector: { inputs: [], outputs: [] },
    icon: { text: 'G', glyph: 'wave' },
  };
}

/** Pixels of a chart's canvas close to a colour, and the number of distinct colours drawn. */
async function canvasStats(win: Page, testId: string, color?: string): Promise<{ near: number; distinct: number; painted: number }> {
  return win.evaluate(([id, c]) => {
    const host = document.querySelector(`[data-testid="${id}"]`)!;
    const canvas = host.querySelector('canvas')!;
    const ctx = canvas.getContext('2d')!;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let target: number[] | null = null;
    if (c) {
      const probe = document.createElement('canvas').getContext('2d')!;
      probe.fillStyle = getComputedStyle(host).getPropertyValue(c).trim();
      probe.fillRect(0, 0, 1, 1);
      target = Array.from(probe.getImageData(0, 0, 1, 1).data.slice(0, 3));
    }
    let near = 0;
    const colours = new Set<number>();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 200) continue;
      colours.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
      if (target && Math.abs(data[i] - target[0]) + Math.abs(data[i + 1] - target[1]) + Math.abs(data[i + 2] - target[2]) < 40) near++;
    }
    return { near, distinct: colours.size, painted: Number(canvas.dataset['painted'] ?? 0) };
  }, [testId, color] as const);
}

test('a program feeds a multi-plot graph, an intensity graph and a fast chart; they draw, export and read out', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'lf-e2e-graphs-')), 'graphs.lfp');
  writeFileSync(file, JSON.stringify(graphsProgram()));
  const { app, win } = await launch();
  expect(await win.evaluate((p) => (window as unknown as { lf: { doc: { open(p: string): Promise<{ ok: boolean }> } } }).lf.doc.open(p), file)).toMatchObject({ ok: true });
  await menu(app, 'View', 'Panel / Diagram');
  const graph = win.getByTestId('chart-graph');
  const heat = win.getByTestId('chart-intensityGraph');
  const stream = win.getByTestId('chart-chart');
  await expect(graph).toBeVisible();
  await expect(heat).toBeVisible();
  const before = await canvasStats(win, 'chart-graph', '--plot-1');

  // Count animation frames while the run streams ~1000 points a second into the chart.
  await win.evaluate(() => {
    const w = window as unknown as { __frames: number[] };
    w.__frames = [];
    const tick = (t: number) => {
      w.__frames.push(t);
      if (w.__frames.length < 2000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await menu(app, 'Run', 'Run');
  await expect(win.getByTestId('run-status')).not.toHaveText('Ready', { timeout: 5000 });
  await expect(win.getByTestId('run-status')).toHaveText('Ready', { timeout: 30_000 });

  // Multi-plot graph: three plots, named from the item's settings, the unnamed one by number; plot 1 is drawn.
  const entries = graph.getByTestId('chart-legend-entry');
  await expect(entries).toHaveCount(3);
  await expect(entries).toHaveText(['Sine', 'Cosine', 'Plot 2']);
  const after = await canvasStats(win, 'chart-graph', '--plot-1');
  expect(after.near).toBeGreaterThan(before.near + 100);

  // Intensity graph: a colour image (many distinct colours) and a colour scale from 0 to 23 * 15.
  const heatStats = await canvasStats(win, 'chart-intensityGraph');
  expect(heatStats.distinct).toBeGreaterThan(30);
  await expect(heat.getByTestId('chart-colorbar')).toBeVisible();
  await expect(heat.getByTestId('chart-colorbar')).toContainText('345');
  await expect(heat.getByTestId('chart-colorbar')).toContainText('Power (W)');

  // Chart: the whole 1.5 kHz stream arrived and was drawn without flooding the UI with paints.
  const streamStats = await canvasStats(win, 'chart-chart', '--plot-1');
  expect(streamStats.near).toBeGreaterThan(100);
  const frames = await win.evaluate(() => (window as unknown as { __frames: number[] }).__frames);
  const gaps = frames.slice(1).map((t, i) => t - frames[i]);
  gaps.sort((a, b) => a - b);
  const p95 = gaps[Math.floor(gaps.length * 0.95)];
  expect(frames.length).toBeGreaterThan(30);
  expect(p95).toBeLessThan(100);   // the UI kept animating while points streamed in
  expect(streamStats.painted).toBeLessThan(frames.length + 5);   // at most one chart paint per animation frame

  await win.emulateMedia({ colorScheme: 'light' });
  await win.screenshot({ path: 'e2e/screenshots/graphs-light.png' });
  await win.emulateMedia({ colorScheme: 'dark' });
  await win.waitForTimeout(300);
  await win.screenshot({ path: 'e2e/screenshots/graphs-dark.png' });

  // Right-click: the menu has the exports; Show Cursors adds two cursors with a readout and a delta.
  // The item box takes the pointer while the panel is edited; its right-click still opens the chart's menu.
  const graphItem = win.locator('[data-id="mp"]');
  await graphItem.click({ button: 'right', position: { x: 200, y: 100 } });
  const menuEl = win.getByRole('menu');
  await expect(menuEl.getByRole('menuitem', { name: 'Export Data to CSV…' })).toBeVisible();
  await expect(menuEl.getByRole('menuitem', { name: 'Export Image…' })).toBeVisible();
  await menuEl.getByRole('menuitem', { name: 'Show Cursors' }).click();
  const readout = graph.getByTestId('chart-readout');
  await expect(readout).toContainText('C1: x');
  await expect(readout).toContainText('Δx');
  const firstText = await readout.textContent();
  const handle = graph.getByTestId('chart-cursor-1');
  const hb = (await handle.boundingBox())!;
  await win.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await win.mouse.down();
  await win.mouse.move(hb.x + hb.width / 2 + 60, hb.y + hb.height / 2, { steps: 5 });
  await win.mouse.up();
  await expect.poll(() => readout.textContent()).not.toBe(firstText);

  // Copy Image puts a PNG on the system clipboard.
  await app.evaluate(async ({ clipboard }) => clipboard.clear());
  await graphItem.click({ button: 'right', position: { x: 200, y: 100 } });
  await win.getByRole('menu').getByRole('menuitem', { name: 'Copy Image' }).click();
  await expect.poll(() => app.evaluate(async ({ clipboard }) => clipboard.has('image/png')), { timeout: 5000 }).toBe(true);
  await win.screenshot({ path: 'e2e/screenshots/graphs-cursors.png' });
  await app.close();
});

test('the Inspector edits a graph\'s legend, axis label and data shape', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'lf-e2e-graphs-')), 'graphs.lfp');
  writeFileSync(file, JSON.stringify(graphsProgram()));
  const { app, win } = await launch();
  expect(await win.evaluate((p) => (window as unknown as { lf: { doc: { open(p: string): Promise<{ ok: boolean }> } } }).lf.doc.open(p), file)).toMatchObject({ ok: true });
  await menu(app, 'View', 'Panel / Diagram');
  await win.locator('[data-id="mp"]').click({ position: { x: 200, y: 100 } });
  await menu(app, 'View', 'Inspector');
  const settings = win.getByTestId('inspector').getByTestId('chart-settings');
  await expect(settings).toBeVisible();
  await expect(settings.getByLabel('Data shape')).toHaveValue('many');   // the 2D array type: several plots
  const graph = win.getByTestId('chart-graph');
  await expect(graph.getByTestId('chart-legend')).toBeVisible();
  await settings.getByLabel('Show legend').uncheck();
  await expect(graph.getByTestId('chart-legend')).toHaveCount(0);
  const label = settings.getByLabel('Y axis Label');
  await label.fill('Volts');
  await label.press('Enter');
  await settings.getByLabel('Y axis Autoscale').uncheck();
  await expect(settings.getByLabel('Y axis Minimum')).toBeEnabled();
  await settings.getByLabel('Y axis Log scale').check();
  // Each change went into the document: the Inspector shows it back from the saved item.
  await expect(settings.getByLabel('Y axis Label')).toHaveValue('Volts');
  await expect(settings.getByLabel('Y axis Log scale')).toBeChecked();
  await expect(settings.getByLabel('Show legend')).not.toBeChecked();
  await expect(win.getByTestId('chart-graph')).toBeVisible();
  await win.screenshot({ path: 'e2e/screenshots/graphs-inspector.png' });
  await app.close();
});
