// Diagram e2e: the classic first program, built with the mouse from an empty program. A While loop, a Stop
// button and a chart dragged into it, a random number and a Wait added from the loop's own right-click menu, a
// constant made from the Wait's port, wires drawn by dragging. Run it: the chart fills while it runs, clicking Stop
// on the panel ends the run.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';

const SHOTS = process.env.LF_E2E_SHOTS;   // optional folder for step screenshots while debugging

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

async function shot(win: Page, name: string): Promise<void> {
  if (SHOTS) await win.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function center(l: Locator): Promise<{ x: number; y: number }> {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Waits until `l` stops moving (the canvas animates when it reveals a new or selected node). */
async function settled(l: Locator): Promise<{ x: number; y: number }> {
  let prev = await center(l);
  for (let i = 0; i < 20; i++) {
    await l.page().waitForTimeout(120);
    const cur = await center(l);
    if (Math.abs(cur.x - prev.x) < 0.5 && Math.abs(cur.y - prev.y) < 0.5) return cur;
    prev = cur;
  }
  return prev;
}

type Where = Locator | { x: number; y: number } | (() => Promise<{ x: number; y: number }>);
const at = async (w: Where): Promise<{ x: number; y: number }> => (typeof w === 'function' ? w() : 'x' in w ? w : settled(w));

/** A slow mouse drag, the way a person moves a node or draws a wire. Points are read once the canvas is still. */
async function drag(win: Page, fromW: Where, toW: Where): Promise<void> {
  const from = await at(fromW);
  const to = await at(toW);
  await win.mouse.move(from.x, from.y);
  await win.mouse.down();
  for (let i = 1; i <= 12; i++) await win.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12);
  await win.mouse.up();
}

/** A point inside the loop, as fractions of its box, read once the canvas is still. */
const inLoop = (loop: Locator, fx: number, fy: number) => async () => {
  await settled(loop);
  const b = (await loop.boundingBox())!;
  return { x: b.x + b.width * fx, y: b.y + b.height * fy };
};

async function quickAdd(app: ElectronApplication, win: Page, query: string, title: string): Promise<void> {
  await menu(app, 'Edit', 'Quick Add…');
  const qa = win.getByTestId('quick-add');
  await expect(qa).toBeVisible();
  await qa.getByRole('combobox').fill(query);
  await qa.getByRole('option', { name: new RegExp(`^${title}`) }).first().click();
  await expect(qa).toBeHidden();
  await win.waitForTimeout(400);   // the new node is selected and revealed with a short animation
}

/** The diagram node whose flow id is `frame/id` for some id (frame '' = top level), by its terminal label or title. */
const terminal = (win: Page, label: string): Locator =>
  win.locator('.react-flow__node-lfTerminal', { has: win.locator('.lf-term-label', { hasText: new RegExp(`^${label}$`) }) });

test('build the stop-button loop with the mouse, run it, and stop it from the panel', async () => {
  const { app, win } = await launch();
  await menu(app, 'File', 'New Program');
  await win.waitForSelector('[data-testid="diagram"]');
  await menu(app, 'View', 'Split View');
  await win.waitForTimeout(300);
  const diagram = win.getByTestId('diagram');
  const box = (await diagram.boundingBox())!;

  // 1. A While loop from the empty canvas's right-click menu.
  await win.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.2, { button: 'right' });
  await win.getByRole('menuitem', { name: 'Add While Loop' }).click();
  const loop = win.locator('.react-flow__node-lfStructure');
  await expect(loop).toHaveCount(1);
  await shot(win, '01-loop');

  // 2. A Stop button and a chart, found by search; their terminals land on the canvas outside the loop.
  await win.mouse.move(box.x + 60, box.y + box.height * 0.75);
  await quickAdd(app, win, 'stop button', 'Button');
  await win.mouse.move(box.x + 60, box.y + box.height * 0.9);
  await quickAdd(app, win, 'chart', 'Chart');
  const stopTerm = terminal(win, 'Button');
  const chartTerm = terminal(win, 'Chart');
  await expect(stopTerm).toHaveCount(1);
  await expect(chartTerm).toHaveCount(1);
  // Bring everything into view, as a user would before dragging.
  await menu(app, 'View', 'Zoom to Fit');
  await shot(win, '02-terminals');

  // 3. Drag both terminals into the loop. They really move: their flow ids now carry the loop's frame.
  await drag(win, stopTerm.locator('.lf-term-label'), inLoop(loop, 0.55, 0.72));
  await expect(stopTerm).toHaveAttribute('data-id', /\/f0\//);
  await drag(win, chartTerm.locator('.lf-term-label'), inLoop(loop, 0.75, 0.35));
  await expect(chartTerm).toHaveAttribute('data-id', /\/f0\//);
  await shot(win, '03-terminals-in-loop');

  // 4. Inside the loop, its right-click menu adds nodes there: a random number and a Wait.
  await settled(loop);
  const lb = (await loop.boundingBox())!;
  await win.mouse.click(lb.x + lb.width * 0.2, lb.y + lb.height * 0.3, { button: 'right' });
  await win.getByRole('menuitem', { name: 'Quick Add…' }).click();
  const qa = win.getByTestId('quick-add');
  await qa.getByRole('combobox').fill('random');
  await qa.getByRole('option', { name: /^Random Number/ }).first().click();
  const random = win.locator('.react-flow__node-lfNode', { hasText: 'Random Number' });
  await expect(random).toHaveAttribute('data-id', /\/f0\//);

  await win.mouse.click(lb.x + lb.width * 0.25, lb.y + lb.height * 0.75, { button: 'right' });
  await win.getByRole('menuitem', { name: 'Quick Add…' }).click();
  await qa.getByRole('combobox').fill('wait');
  await qa.getByRole('option').filter({ has: win.locator('.lf-qa-title', { hasText: /^Wait$/ }) }).first().click();
  const wait = win.locator('.react-flow__node-lfNode').filter({ has: win.locator('.lf-node-title', { hasText: /^Wait$/ }) });
  await expect(wait).toHaveAttribute('data-id', /\/f0\//);
  await shot(win, '04-nodes-in-loop');

  // 5. Right-click the Wait's input port: Create Constant makes a wired number; set it to 20 ms.
  await wait.locator('.react-flow__handle-left').first().click({ button: 'right' });
  await win.getByRole('menuitem', { name: 'Create Constant' }).click();
  const k = win.locator('.react-flow__node-lfConst');
  await expect(k).toHaveCount(1);
  await expect(k).toHaveAttribute('data-id', /\/f0\//);
  await k.locator('.lf-const').dblclick();
  await k.locator('input').fill('20');
  await k.locator('input').press('Enter');
  await expect(k.locator('.lf-const-value')).toHaveText('20');

  // 6. Wires, drawn by dragging from an output to an input: Button to the stop terminal, random to the chart.
  // A wrong drop says why instead of vanishing: a number into the true/false stop terminal. No wire is added.
  // Two wires so far: 20 to Wait, and random to the chart (Quick Add wires a new node to the selected terminal).
  await expect(win.locator('.react-flow__edge')).toHaveCount(2);
  await drag(win, random.locator('.react-flow__handle-right'), loop.locator('.react-flow__handle[data-handleid="io:stop"]'));
  await expect(win.locator('.lf-toast').filter({ hasText: /^Cannot connect: this input takes .+, but the wire brings .+\.$/ })).toBeVisible();
  await expect(win.locator('.react-flow__edge')).toHaveCount(2);
  await drag(win, stopTerm.locator('.react-flow__handle'), loop.locator('.react-flow__handle[data-handleid="io:stop"]'));
  await drag(win, random.locator('.react-flow__handle-right'), chartTerm.locator('.react-flow__handle'));
  await expect(win.locator('.react-flow__edge')).toHaveCount(3);
  await shot(win, '05-wired');
  await expect(win.getByTestId('run-status')).toHaveText('Ready');

  // 7. Run: it keeps running, and the chart fills while it does.
  await menu(app, 'Run', 'Run');
  await expect(win.getByTestId('run-status')).toHaveText('Running');
  const chart = win.getByTestId('chart-chart');
  await expect.poll(async () => Number(await chart.getAttribute('data-points')), { timeout: 10_000 }).toBeGreaterThan(5);
  await expect(win.getByTestId('run-status')).toHaveText('Running');
  await shot(win, '06-running');

  // 8. Click Stop on the panel: the run ends on its own (no Abort).
  await win.getByTestId('panel-canvas').getByRole('button', { name: 'Button', exact: true }).click();
  await expect(win.getByTestId('run-status')).not.toHaveText('Running', { timeout: 10_000 });
  await expect(win.getByTestId('run-status')).toHaveText('Ready');
  const points = Number(await chart.getAttribute('data-points'));
  expect(points).toBeGreaterThan(5);
  await shot(win, '07-stopped');
  await app.close();
});
