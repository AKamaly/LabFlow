// Keyboard-only e2e: add-two-numbers built with the keyboard only. Tab into the diagram, Quick Add the nodes (Cmd+K is
// a native menu accelerator, so the test clicks that menu item, as the key does), wire every port with W, arrows
// and Enter, set the controls by typing, run, and read 5 + 7 = 12. Along the way it checks the ARIA the canvas
// exposes (roles, names, the active descendant, live announcements), Shift+arrow moves as one undo step, the
// panel's Tab order and arrow moves, Help > Keyboard Shortcuts, and reduced motion. No axe checker is installed
// (and no dependency is added), so the key attributes are asserted directly.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

async function launch(): Promise<{ app: ElectronApplication; win: Page }> {
  const dir = mkdtempSync(join(tmpdir(), 'lf-e2e-a11y-'));
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      LABFLOW_SETTINGS_FILE: join(dir, 'settings.json'),
      LABFLOW_RECOVERY_DIR: mkdtempSync(join(tmpdir(), 'lf-e2e-recovery-')),
      LABFLOW_TEST_DONT_SAVE: '1',
      LABFLOW_LOCALE: 'en',
    },
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.lf-app');
  return { app, win };
}

/** Runs a menu command by its id (what its accelerator does). */
async function command(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate(({ Menu, BrowserWindow }, cmd) => {
    const m = Menu.getApplicationMenu()!.getMenuItemById(cmd)!;
    m.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
  }, id);
}

const focusedTestId = (win: Page) => win.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['testid'] ?? document.activeElement?.tagName ?? '');

/** Quick Add from the keyboard: type the query, move to the entry with arrows, Enter. Focus comes back to the canvas. */
async function quickAdd(app: ElectronApplication, win: Page, query: string, title: string): Promise<void> {
  await command(app, 'edit.quickAdd');
  const qa = win.getByTestId('quick-add');
  await expect(qa).toBeVisible();
  await win.keyboard.type(query);
  for (let i = 0; i < 15; i++) {
    const active = (await qa.locator('[role="option"][aria-selected="true"] .lf-qa-title').textContent()) ?? '';
    if (active === title) break;
    await win.keyboard.press('ArrowDown');
  }
  await expect(qa.locator('[role="option"][aria-selected="true"] .lf-qa-title')).toHaveText(title);
  await win.keyboard.press('Enter');
  await expect(qa).toBeHidden();
  await expect.poll(() => focusedTestId(win)).toBe('diagram');
}

/** Presses `key` until the wire bar matches, at most `n` times. */
async function pressUntil(win: Page, key: string, re: RegExp, n = 6): Promise<boolean> {
  const bar = win.getByTestId('wire-bar');
  for (let i = 0; i <= n; i++) {
    if (re.test((await bar.textContent()) ?? '')) return true;
    if (i < n) await win.keyboard.press(key);
  }
  return false;
}

async function wire(win: Page, fromPort: RegExp, target: RegExp, toPort: RegExp): Promise<void> {
  const bar = win.getByTestId('wire-bar');
  await win.keyboard.press('w');
  await expect(bar).toBeVisible();
  expect(await pressUntil(win, 'ArrowDown', fromPort)).toBe(true);
  await win.keyboard.press('Enter');
  if (!(await pressUntil(win, 'ArrowDown', target))) expect(await pressUntil(win, 'ArrowUp', target, 10)).toBe(true);
  await win.keyboard.press('Enter');
  expect(await pressUntil(win, 'ArrowDown', toPort)).toBe(true);
  await win.keyboard.press('Enter');
  await expect(bar).toBeHidden();
  await expect(win.getByTestId('diagram-live')).toContainText('Wired.');
}

test('add-two-numbers with the keyboard only: Quick Add, keyboard wiring, run', async () => {
  const { app, win } = await launch();
  try {
    await command(app, 'file.newProgram');
    const diagram = win.getByTestId('diagram');
    await expect(diagram).toBeVisible();

    // The canvas is one Tab stop with an application role, a description of its keys, and a live region.
    await expect(diagram).toHaveAttribute('role', 'application');
    await expect(diagram).toHaveAttribute('aria-roledescription', 'block diagram');
    const describedBy = await diagram.getAttribute('aria-describedby');
    await expect(win.locator(`[id="${describedBy}"]`)).toContainText('Arrow keys select the nearest node');
    await expect(win.getByTestId('diagram-live')).toHaveAttribute('aria-live', 'polite');
    let tabs = 0;
    while ((await focusedTestId(win)) !== 'diagram' && tabs < 120) {
      await win.keyboard.press('Tab');
      tabs++;
    }
    expect(await focusedTestId(win)).toBe('diagram');

    // Arrows on an empty diagram say so.
    await win.keyboard.press('ArrowDown');
    await expect(win.getByTestId('diagram-live')).toContainText('The diagram is empty');

    // Place the nodes. Each pick is announced as selected; Escape clears it, so the next pick wires nothing by itself.
    const live = win.getByTestId('diagram-live');
    for (const [query, title, said] of [
      ['numeric control', 'Numeric Control', 'Numeric control'], ['numeric control', 'Numeric Control', 'Numeric 2 control'],
      ['add', 'Add', 'Add'], ['numeric indicator', 'Numeric Indicator', 'Numeric 3 indicator'],
    ] as const) {
      await quickAdd(app, win, query, title);
      await expect(live).toContainText(`Selected ${said}.`);
      await win.keyboard.press('Escape');
      await expect(live).toContainText('Selection cleared.');
    }
    await expect(win.locator('.react-flow__node')).toHaveCount(4);
    await expect(win.locator('.react-flow__edge')).toHaveCount(0);

    // Nodes and ports have roles and names; the selected node is the canvas's active descendant.
    const add = win.locator('[role="group"][aria-roledescription="node"]').filter({ has: win.locator('.lf-glyph') });
    await expect(add).toHaveAttribute('aria-label', /^Add\. Inputs: a, .+, b, .+\. Outputs: /);
    await expect(add.locator('.react-flow__handle[data-handleid="i:a"]')).toHaveAttribute('aria-label', /^Input a, /);
    await expect(win.locator('[aria-roledescription="terminal"][aria-label^="Numeric control"]')).toHaveCount(1);
    await expect(win.locator('[aria-roledescription="terminal"][aria-label^="Numeric 3 indicator"]')).toHaveCount(1);

    // Wire every port from the keyboard: first node in reading order, then down the column.
    await win.keyboard.press('ArrowDown');
    await expect(win.getByTestId('diagram-live')).toContainText('Selected Numeric control.');
    const active = await diagram.getAttribute('aria-activedescendant');
    expect(active).toBeTruthy();
    await expect(win.locator(`[id="${active}"]`)).toHaveAttribute('aria-label', /^Numeric control/);
    await wire(win, /Output value/, /to Add\./, /: Input a,/);
    await expect(win.locator('.react-flow__edge')).toHaveCount(1);

    await win.keyboard.press('ArrowDown');
    await expect(win.getByTestId('diagram-live')).toContainText('Selected Numeric 2 control.');
    await wire(win, /Output value/, /to Add\./, /: Input b,/);

    await win.keyboard.press('ArrowDown');
    await expect(win.getByTestId('diagram-live')).toContainText('Selected Add.');
    await wire(win, /Wire from Add: Output/, /to Numeric 3 indicator\./, /: Input value/);
    await expect(win.locator('.react-flow__edge')).toHaveCount(3);
    await expect(win.locator('.react-flow__edge[aria-label^="Wire from Add"]')).toHaveCount(1);

    // Escape on the first wire step leaves wire mode.
    await win.keyboard.press('w');
    await win.keyboard.press('Escape');
    await expect(win.getByTestId('wire-bar')).toBeHidden();
    await expect(win.getByTestId('diagram-live')).toContainText('Wiring cancelled.');

    // Set the controls by typing, run, and read the sum.
    await command(app, 'view.split');
    const panel = win.getByTestId('panel-canvas');
    for (const [label, v] of [['Numeric', '5'], ['Numeric 2', '7']] as const) {
      const input = panel.getByLabel(label, { exact: true });
      await input.focus();
      await win.keyboard.press('ControlOrMeta+a');
      await win.keyboard.type(v);
      await win.keyboard.press('Enter');
    }
    await expect(win.getByTestId('run-status')).toHaveText('Ready');
    await command(app, 'run.run');
    const out = panel.getByLabel('Numeric 3', { exact: true });
    await expect.poll(async () => Number(await out.inputValue()), { timeout: 10_000 }).toBe(12);
    await expect(win.getByTestId('run-live')).toHaveText('Program stopped.');
    await win.screenshot({ path: join(__dirname, '../test-results/a11y-keyboard-add.png') }).catch(() => undefined);
  } finally {
    await app.close();
  }
});

test('Shift+arrows move as one undo step; Enter edits a constant; F2 renames; panel Tab order and arrows; shortcuts; reduced motion', async () => {
  const { app, win } = await launch();
  try {
    await command(app, 'file.newProgram');
    const diagram = win.getByTestId('diagram');
    await expect(diagram).toBeVisible();
    await diagram.focus();
    await quickAdd(app, win, 'add', 'Add');
    await expect(win.getByTestId('diagram-live')).toContainText('Selected Add.');
    const node = win.locator('.react-flow__node').first();
    const pos = () => node.evaluate((el) => (el as HTMLElement).style.transform);
    const before = await pos();
    // Shift+arrows: three presses while Shift is held are one move, committed when Shift comes up.
    await win.keyboard.down('Shift');
    for (let i = 0; i < 3; i++) await win.keyboard.press('ArrowRight');
    await expect.poll(pos).not.toBe(before);
    await win.keyboard.up('Shift');
    await win.waitForTimeout(300);
    const moved = await pos();
    const x = (t: string) => Number(/translate\(([-\d.]+)px/.exec(t)?.[1]);
    expect(x(moved) - x(before)).toBe(24);
    await command(app, 'edit.undo');
    await expect.poll(pos).toBe(before);

    // F2 renames the node through its label; Escape cancels, Enter commits.
    await diagram.focus();
    await win.keyboard.press('F2');
    const rename = win.getByTestId('diagram-rename');
    await expect(rename).toBeFocused();
    await win.keyboard.type('Total');
    await win.keyboard.press('Enter');
    await expect(win.locator('.lf-node-title')).toHaveText('Total');
    await expect.poll(() => focusedTestId(win)).toBe('diagram');

    // Enter on a constant edits it; Enter commits and focus returns to the canvas.
    await win.keyboard.press('Escape');
    await quickAdd(app, win, 'number constant', 'Number Constant');
    await expect(win.getByTestId('diagram-live')).toContainText('Selected Constant 0.');
    await win.keyboard.press('Enter');
    const box = win.locator('.lf-const-input');
    await expect(box).toBeFocused();
    await win.keyboard.press('ControlOrMeta+a');
    await win.keyboard.type('42');
    await win.keyboard.press('Enter');
    await expect(win.locator('.lf-const-value')).toHaveText('42');
    await expect.poll(() => focusedTestId(win)).toBe('diagram');
    await expect(win.locator('[aria-roledescription="constant"]')).toHaveAttribute('aria-label', /^Constant 42/);

    // A wire the types refuse says why, through the same check the mouse gets, and stays on the port step.
    await win.keyboard.press('Escape');
    await expect(win.getByTestId('diagram-live')).toContainText('Selection cleared.');
    await quickAdd(app, win, 'text constant', 'Text Constant');
    await expect(win.getByTestId('diagram-live')).toContainText('Selected Constant, empty.');
    await win.keyboard.press('w');
    await win.keyboard.press('Enter');
    if (!(await pressUntil(win, 'ArrowUp', /to Total \(Add\)\./))) expect(await pressUntil(win, 'ArrowDown', /to Total \(Add\)\./, 10)).toBe(true);
    await win.keyboard.press('Enter');
    await win.keyboard.press('Enter');
    await expect(win.getByTestId('diagram-live')).toContainText('Cannot connect');
    await expect(win.getByTestId('wire-bar')).toBeVisible();
    await expect(win.locator('.react-flow__edge')).toHaveCount(0);
    for (let i = 0; i < 3; i++) await win.keyboard.press('Escape');
    await expect(win.getByTestId('wire-bar')).toBeHidden();

    // Panel: Tab follows reading order and selects; arrows move the selected item.
    await quickAdd(app, win, 'numeric control', 'Numeric Control');
    await quickAdd(app, win, 'numeric indicator', 'Numeric Indicator');
    await command(app, 'view.split');
    const panel = win.getByTestId('panel-canvas');
    await panel.focus();
    await win.keyboard.press('Tab');
    const first = await win.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['id'] ?? '');
    const items = await panel.locator('.lf-item').evaluateAll((els) => els.map((e) => {
      const r = e.getBoundingClientRect();
      return { id: (e as HTMLElement).dataset['id'] ?? '', top: r.top, left: r.left };
    }));
    const reading = [...items].sort((a, b) => a.top - b.top || a.left - b.left);
    expect(first).toBe(reading[0].id);
    const item = panel.locator(`.lf-item[data-id="${first}"]`);
    await expect(item).toHaveAttribute('data-selected', 'true');
    await expect(item).toHaveAttribute('aria-label', /, control$|, indicator$/);
    const left0 = await item.evaluate((el) => (el as HTMLElement).style.left);
    await win.keyboard.press('ArrowRight');
    await expect.poll(() => item.evaluate((el) => (el as HTMLElement).style.left)).not.toBe(left0);

    // Help > Keyboard Shortcuts lists the canvas keys.
    await command(app, 'help.shortcuts');
    const sheet = win.getByTestId('shortcuts-sheet');
    await expect(sheet).toContainText('Diagram canvas');
    await expect(sheet).toContainText('Start a wire from the selected node');
    await expect(sheet).toContainText('Shift+Arrow keys');
    await expect(sheet).toContainText('Panel canvas');
    await win.keyboard.press('Escape');

    // Reduced motion: animations stop.
    await win.emulateMedia({ reducedMotion: 'reduce' });
    const dur = await win.evaluate(() => {
      const el = document.createElement('span');
      el.className = 'lf-value-bubble';
      document.body.appendChild(el);
      const d = getComputedStyle(el).animationDuration;
      el.remove();
      return { d, mq: matchMedia('(prefers-reduced-motion: reduce)').matches };
    });
    expect(dur.mq).toBe(true);
    expect(parseFloat(dur.d)).toBeLessThan(0.001);
  } finally {
    await app.close();
  }
});
