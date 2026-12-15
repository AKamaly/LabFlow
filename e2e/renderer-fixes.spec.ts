// Fix wave (renderer) e2e: keys reach the diagram only from inside its canvas (I1, I2), a Text Area keeps its
// Backspace (I4), control values survive a remount (I9), Find selects on the canvas (I10), Create Subprogram from
// Selection (I11), and a dirty Type editor sheet asks before it is replaced or the window closes (C1).
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs';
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

/** A copy of the Add example in a temp folder, open, with its diagram drawn. */
async function openAdder(win: Page): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'lf-e2e-renderer-'));
  const path = join(dir, 'adder.lfp');
  copyFileSync(join(__dirname, '../examples/add-two-numbers.lfp'), path);
  const r = await win.evaluate((p) => window.lf.doc.open(p), path);
  expect(r).toMatchObject({ ok: true });
  await win.waitForSelector('.react-flow__node-lfNode');
  return (r as { value: string }).value;
}

const nodes = (win: Page) => win.locator('.react-flow__node');
const addNode = (win: Page) => win.locator('.react-flow__node[data-id="add"]');

test('Delete and Backspace act on the diagram only from inside the canvas (I1)', async () => {
  const { app, win } = await launch();
  await openAdder(win);
  const before = await nodes(win).count();
  await addNode(win).click();
  await expect(addNode(win)).toHaveClass(/selected/);
  // Focus leaves the canvas (a dock tab, the tab strip): Backspace there deletes nothing.
  await win.locator('.lf-tab').first().click();
  await win.keyboard.press('Backspace');
  await win.keyboard.press('Delete');
  await win.waitForTimeout(200);
  expect(await nodes(win).count()).toBe(before);
  // Back in the canvas, Backspace deletes the selection.
  await addNode(win).click();
  await win.keyboard.press('Backspace');
  await expect(addNode(win)).toHaveCount(0);
  await app.close();
});

test('copy and cut elsewhere are not taken by the diagram (I2)', async () => {
  const { app, win } = await launch();
  await openAdder(win);
  const before = await nodes(win).count();
  await addNode(win).click();
  // Select text outside the canvas (the tab's name), then cut and copy as the Edit menu would.
  const taken = await win.evaluate(() => {
    const tab = document.querySelector('.lf-tab')!;
    (document.activeElement as HTMLElement | null)?.blur();
    const range = document.createRange();
    range.selectNodeContents(tab);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    const data = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
    document.dispatchEvent(new ClipboardEvent('cut', { clipboardData: data, bubbles: true, cancelable: true }));
    return data.types.length;
  });
  expect(taken).toBe(0);
  await win.waitForTimeout(200);
  expect(await nodes(win).count()).toBe(before);
  await app.close();
});

test('Backspace in a Text Area edits the text, not the panel (I4); values survive a remount (I9)', async () => {
  const { app, win } = await launch();
  const docId = await openAdder(win);
  expect(await win.evaluate((id) => window.lf.doc.apply(id, [{
    op: 'addPanelItem',
    item: { id: 'note', kind: 'textArea', role: 'control', label: 'Note', showLabel: true, x: 40, y: 220, w: 160, h: 60,
      type: { k: 'string' }, value: '', props: {} },
    terminal: { id: 'note', kind: 'terminal', x: 20, y: 260, config: { item: 'note' } },
  }] as never, 'Add note'), docId)).toMatchObject({ ok: true });
  await menu(app, 'View', 'Panel / Diagram');
  const note = win.locator('.lf-item[data-id="note"] textarea');
  await expect(note).toBeVisible();
  await note.click();
  await win.keyboard.type('abc');
  await win.keyboard.press('Backspace');
  await expect(note).toHaveValue('ab');
  await expect(win.locator('.lf-item[data-id="note"]')).toHaveCount(1);
  // I9: a typed control value is the same one Run sends, and it is still there after Panel / Diagram twice.
  const a = win.locator('.lf-item[data-id="a"] input').first();
  await a.fill('5');
  await a.press('Enter');
  await menu(app, 'View', 'Panel / Diagram');
  await win.waitForSelector('.react-flow__node-lfNode');
  await menu(app, 'View', 'Panel / Diagram');
  await expect(win.locator('.lf-item[data-id="a"] input').first()).toHaveValue(/^5(\.0+)?$/);
  await app.close();
});

test('Find selects the hit on the canvas (I10)', async () => {
  const { app, win } = await launch();
  await openAdder(win);
  await expect(win.locator('.react-flow__node.selected')).toHaveCount(0);
  await menu(app, 'Edit', 'Find…');
  const find = win.getByTestId('find-panel');
  await find.getByRole('textbox', { name: 'Find' }).fill('add');
  const hit = find.locator('li').first();
  await expect(hit).toBeVisible();
  await hit.click();
  await expect(win.locator('.react-flow__node.selected')).toHaveCount(1);
  await expect(addNode(win)).toHaveClass(/selected/);
  await app.close();
});

test('Create Subprogram from Selection makes the subprogram in one undo step (I11)', async () => {
  const { app, win } = await launch();
  const docId = await openAdder(win);
  await addNode(win).click();
  await menu(app, 'Edit', 'Create Subprogram from Selection');
  const prompt = win.getByTestId('shell-prompt');
  await expect(prompt).toBeVisible();
  await prompt.getByRole('textbox').fill('Adder2');
  await prompt.getByRole('button', { name: 'Create' }).click();
  await expect(prompt).toBeHidden();
  const list = async () => (await win.evaluate(() => window.lf.doc.list())).map((d) => d.path ?? '');
  await expect.poll(async () => (await list()).some((p) => p.endsWith('/Adder2.lfp'))).toBe(true);
  // One undo step puts the selection back in the caller.
  expect(await win.evaluate((id) => window.lf.doc.undo(id), docId)).toMatchObject({ ok: true, value: true });
  expect(await win.evaluate((id) => window.lf.doc.redo(id), docId)).toMatchObject({ ok: true, value: true });
  await app.close();
});

test('a dirty Type editor asks before another type replaces it and before the window closes (C1)', async () => {
  const { serializeTypeDef, newTypeDef } = await import('../src/shared/model/typedef');
  const { serializeProject } = await import('../src/shared/model/schema');
  const dir = mkdtempSync(join(tmpdir(), 'lf-e2e-c1-'));
  writeFileSync(join(dir, 'Volt.lftype'), serializeTypeDef(newTypeDef('Volt', { k: 'f64' })));
  writeFileSync(join(dir, 'Amp.lftype'), serializeTypeDef(newTypeDef('Amp', { k: 'f64' })));
  writeFileSync(join(dir, 'Bench.lfproj'), serializeProject({ format: 'labflow.project', version: 1, name: 'Bench',
    programs: ['Volt.lftype', 'Amp.lftype'], instruments: [] }));
  const { app, win } = await launch();
  expect(await win.evaluate((p) => window.lf.project.open(p), join(dir, 'Bench.lfproj'))).toMatchObject({ ok: true });
  await win.getByTestId('program-Volt.lftype').getByRole('button').first().click();
  const sheet = win.getByTestId('typedef-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByRole('textbox', { name: 'Type name' }).fill('Volts');
  // Another type would replace the sheet: Save / Don't Save / Cancel, and Cancel keeps the edit.
  // (The sheet covers the tree, so the open comes from the tree's own handler, as a method's openClass event does.)
  await win.getByTestId('program-Amp.lftype').getByRole('button').first().dispatchEvent('click');
  const prompt = win.getByTestId('shell-prompt');
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText('Volt.lftype');
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet.getByRole('textbox', { name: 'Type name' })).toHaveValue('Volts');
  // Closing the window asks too; Cancel keeps the window open.
  void app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  await win.waitForTimeout(300);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  await expect(sheet.getByRole('textbox', { name: 'Type name' })).toHaveValue('Volts');
  // Don't Save lets the window close.
  const closed = win.waitForEvent('close');
  void app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await prompt.getByRole('button', { name: 'Don’t Save' }).click();
  await closed;
  await app.close();
});
