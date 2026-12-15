// Shell e2e: the start screen (recent files, Examples, Templates, getting started, folded Errors dock, the
// TestFlow Agent button opening TestFlow in the browser), Save As renaming the program everywhere, File > Open Project and Close Project,
// Tools > Build Application, Help > Keyboard Shortcuts and File > Print to PDF. Native dialogs are stubbed in main.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

async function launch(settings: string, extra: Record<string, string> = {}): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      ...extra,
      LABFLOW_SETTINGS_FILE: settings,
      LABFLOW_RECOVERY_DIR: mkdtempSync(join(tmpdir(), 'lf-e2e-recovery-')),
      LABFLOW_TEST_DONT_SAVE: '1',
      LABFLOW_LOCALE: 'en',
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

async function menuLabels(app: ElectronApplication, top: string, sub?: string): Promise<string[]> {
  return app.evaluate(({ Menu }, [t, s]) => {
    let items = Menu.getApplicationMenu()!.items.find((i) => i.label === t)!.submenu!.items;
    if (s) items = items.find((i) => i.label === s)!.submenu!.items;
    return items.filter((i) => i.visible !== false).map((i) => i.label);
  }, [top, sub ?? '']);
}

/** Native dialogs answer with these paths (null cancels). */
async function stubDialogs(app: ElectronApplication, o: { save?: string | null; open?: string | null }): Promise<void> {
  await app.evaluate(({ dialog }, d) => {
    const save = async () => (d.save ? { canceled: false, filePath: d.save } : { canceled: true, filePath: '' });
    const open = async () => (d.open ? { canceled: false, filePaths: [d.open] } : { canceled: true, filePaths: [] });
    Object.assign(dialog, { showSaveDialog: save, showOpenDialog: open });
  }, { save: o.save ?? null, open: o.open ?? null });
}

const fresh = () => mkdtempSync(join(tmpdir(), 'lf-e2e-shell-'));

test('start screen: recent files, Examples, Templates, getting started; empty docks stay small', async () => {
  const dir = fresh();
  const settings = join(dir, 'settings.json');
  writeFileSync(join(dir, 'Bench.lfp'), JSON.stringify({ format: 'labflow.program', version: 1, id: 'b', name: 'Bench', description: '',
    panel: { width: 400, height: 300, items: [] }, diagram: { nodes: [], wires: [], notes: [] }, connector: { inputs: [], outputs: [] }, icon: { text: 'B', glyph: 'none' } }));
  writeFileSync(settings, JSON.stringify({ recentFiles: [join(dir, 'Bench.lfp')] }));
  const { app, win } = await launch(settings);
  try {
    const start = win.getByTestId('start-screen');
    await expect(start).toBeVisible();
    await expect(win.getByTestId('start-recent')).toContainText('Bench');
    await expect(start).toContainText('Getting started');
    // The empty Errors dock is a tab strip, not a panel.
    await expect(win.getByTestId('bottom-dock')).toHaveAttribute('data-collapsed', 'true');
    const dockH = (await win.getByTestId('bottom-dock').boundingBox())!.height;
    expect(dockH).toBeLessThan(60);
    // No agent dock: the TestFlow Agent is TestFlow's hosted product, and its button opens it in the browser.
    await expect(win.locator('.lf-right')).toHaveCount(0);
    await expect(win.getByTestId('topbar-agent')).toHaveAttribute('title', 'TestFlow Agent: opens TestFlow in your browser');

    await win.screenshot({ path: join(__dirname, '../test-results/shell-start-screen.png') }).catch(() => undefined);
    await win.getByTestId('start-examples').click();
    await expect(win.getByTestId('examples-browser')).toBeVisible();
    await win.getByRole('button', { name: 'Close examples' }).click();
    await win.getByTestId('start-templates').click();
    await expect(win.getByTestId('template-dialog')).toBeVisible();
    await win.getByTestId('template-dialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(win.getByTestId('template-dialog')).toHaveCount(0);

    // A recent file opens from the start screen.
    await win.getByTestId('start-recent').getByRole('button').first().click();
    await expect(win.locator('.lf-tab.active .lf-tab-name')).toHaveText('Bench');
    await win.screenshot({ path: join(__dirname, '../test-results/shell-start.png') }).catch(() => undefined);
  } finally {
    await app.close();
  }
});

test('Save As renames the program: tab, sidebar, window title, the file, Open Recent', async () => {
  const dir = fresh();
  const { app, win } = await launch(join(dir, 'settings.json'));
  try {
    expect(await win.evaluate(() => window.lf.doc.create())).toMatchObject({ ok: true });
    await expect(win.locator('.lf-tab.active .lf-tab-name')).toHaveText('Untitled');
    const file = join(dir, 'my-first.lfp');
    await stubDialogs(app, { save: join(dir, 'my-first') });
    await menu(app, 'File', 'Save As…');
    await expect(win.locator('.lf-tab.active .lf-tab-name')).toHaveText('my-first');
    await expect(win.locator('.lf-side-item.active')).toHaveText('my-first');
    await expect.poll(() => win.title()).toBe('my-first - LabFlow');
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle())).toBe('my-first - LabFlow');
    await expect.poll(() => existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).name).toBe('my-first');
    await expect.poll(() => menuLabels(app, 'File', 'Open Recent')).toContain('my-first.lfp');

    // Floating palettes open below the panel's layout toolbar, so its buttons stay reachable.
    await menu(app, 'View', 'Panel / Diagram');
    await menu(app, 'View', 'Node Palette');
    await menu(app, 'View', 'Control Palette');
    const bar = (await win.locator('.lf-panel-toolbar').boundingBox())!;
    const pal = (await win.locator('.lf-palettes').boundingBox())!;
    expect(pal.y).toBeGreaterThanOrEqual(bar.y + bar.height);
    await win.getByRole('button', { name: 'Make current values default' }).click({ trial: true });
    await win.screenshot({ path: join(__dirname, '../test-results/shell-palettes.png') }).catch(() => undefined);
  } finally {
    await app.close();
  }
});

test('File > Open Project and Close Project; File > Open takes a project file too', async () => {
  const dir = fresh();
  const program = { format: 'labflow.program', version: 1, id: 'm', name: 'main', description: '', panel: { width: 400, height: 300, items: [] },
    diagram: { nodes: [], wires: [], notes: [] }, connector: { inputs: [], outputs: [] }, icon: { text: 'M', glyph: 'none' } };
  writeFileSync(join(dir, 'main.lfp'), JSON.stringify(program));
  const proj = join(dir, 'Rig.lfproj');
  writeFileSync(proj, JSON.stringify({ format: 'labflow.project', version: 1, name: 'Rig', programs: ['main.lfp'], instruments: [] }));
  const { app, win } = await launch(join(dir, 'settings.json'));
  try {
    expect(await menuLabels(app, 'File')).toEqual(expect.arrayContaining(['Open Project…', 'Close Project']));
    await stubDialogs(app, { open: proj });
    await menu(app, 'File', 'Open Project…');
    await expect(win.locator('.lf-pt-name')).toHaveText('Rig');
    await win.getByTestId('program-main').click();
    await expect(win.locator('.lf-tab.active .lf-tab-name')).toHaveText('main');
    await expect.poll(() => menuLabels(app, 'File', 'Open Recent')).toContain('Rig.lfproj');

    await menu(app, 'File', 'Close Project');
    await expect(win.getByTestId('project-tree')).toHaveCount(0);
    await expect(win.locator('.lf-tab')).toHaveCount(0);
    await expect(win.getByTestId('start-screen')).toBeVisible();

    // File > Open with a project file opens the project.
    await menu(app, 'File', 'Open…');
    await expect(win.locator('.lf-pt-name')).toHaveText('Rig');
  } finally {
    await app.close();
  }
});

test('Tools > Build Application opens the dialog; Help > Keyboard Shortcuts; File > Print to PDF', async () => {
  const dir = fresh();
  // A real program (the add-two-numbers example, renamed main), so the PDF has a diagram on it.
  const example = JSON.parse(readFileSync(join(__dirname, '../examples/add-two-numbers.lfp'), 'utf8'));
  writeFileSync(join(dir, 'main.lfp'), JSON.stringify({ ...example, name: 'main' }));
  const proj = join(dir, 'Rig.lfproj');
  writeFileSync(proj, JSON.stringify({ format: 'labflow.project', version: 1, name: 'Rig', programs: ['main.lfp'], instruments: [] }));
  const { app, win } = await launch(join(dir, 'settings.json'));
  try {
    // No project: Build Application says to open one.
    await menu(app, 'Tools', 'Build Application…');
    await expect(win.locator('.lf-toast').last()).toContainText('Open a project first');
    await stubDialogs(app, { open: proj });
    await menu(app, 'File', 'Open Project…');
    await expect(win.locator('.lf-pt-name')).toHaveText('Rig');
    await menu(app, 'Tools', 'Build Application…');
    const dlg = win.getByRole('dialog', { name: 'Build Application' });
    if (process.platform === 'darwin') {
      await expect(dlg).toBeVisible();
      await expect(dlg.getByLabel('Main program')).toHaveValue('main.lfp');
      // From source there is no LabFlow.app to copy: the build says so instead of failing silently.
      await dlg.getByRole('button', { name: 'Build', exact: true }).click();
      await expect(win.getByTestId('build-status')).toContainText('installed LabFlow');
      await dlg.getByRole('button', { name: 'Close' }).click();
      await expect(dlg).toHaveCount(0);
      // The edited builds were saved into the project file.
      expect(JSON.parse(readFileSync(proj, 'utf8')).builds?.[0]?.main).toBe('main.lfp');
    } else {
      await expect(win.getByRole('dialog')).toContainText('macOS');
    }

    await menu(app, 'Help', 'Keyboard Shortcuts');
    const sheet = win.getByTestId('shortcuts-sheet');
    await expect(sheet).toContainText('Save As…');
    await expect(sheet).toContainText('Step Over');
    await sheet.getByRole('button', { name: 'Close' }).click();

    await win.getByTestId('program-main').click();
    await expect(win.locator('.lf-tab.active .lf-tab-name')).toHaveText('main');
    const pdf = join(dir, 'main.pdf');
    await stubDialogs(app, { save: pdf });
    await menu(app, 'File', 'Print to PDF…');
    await expect.poll(() => existsSync(pdf), { timeout: 15_000 }).toBe(true);
    expect(readFileSync(pdf).subarray(0, 5).toString()).toBe('%PDF-');
    writeFileSync(join(__dirname, '../test-results/shell-print.pdf'), readFileSync(pdf));

    // View > Theme lists the three choices; Tile Left and Right is not offered in the LabFlow layout.
    expect(await menuLabels(app, 'View', 'Theme')).toEqual(['Match System', 'Light', 'Dark']);
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('theme.dark')!.click());
    // Playwright pins the page's prefers-color-scheme, so read what Electron applies to every window.
    await expect.poll(() => app.evaluate(({ nativeTheme }) => [nativeTheme.themeSource, nativeTheme.shouldUseDarkColors])).toEqual(['dark', true]);
    expect(await menuLabels(app, 'View', 'Theme')).toEqual(['Match System', 'Light', 'Dark']);
    expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('theme.dark')!.checked)).toBe(true);
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('theme.light')!.click());
    await expect.poll(() => app.evaluate(({ nativeTheme }) => [nativeTheme.themeSource, nativeTheme.shouldUseDarkColors])).toEqual(['light', false]);
    expect(await menuLabels(app, 'Window')).not.toContain('Tile Left and Right');
  } finally {
    await app.close();
  }
});

/** A tiny stand-in for the packaged LabFlow.app: a real bundle that ditto, plutil and codesign accept. */
function fakeLabFlowApp(dir: string): string {
  const app = join(dir, 'LabFlow.app');
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true });
  mkdirSync(join(app, 'Contents', 'Resources'), { recursive: true });
  writeFileSync(join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleExecutable</key><string>LabFlow</string><key>CFBundleIdentifier</key><string>com.example.fake</string>
<key>CFBundleName</key><string>LabFlow</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>
`);
  writeFileSync(join(app, 'Contents', 'MacOS', 'LabFlow'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(app, 'Contents', 'MacOS', 'LabFlow'), 0o755);
  return app;
}

test('Build Application builds, signs and reveals an app from the dialog (Mac)', async () => {
  test.skip(process.platform !== 'darwin', 'Build Application makes macOS apps');
  const dir = fresh();
  const example = JSON.parse(readFileSync(join(__dirname, '../examples/add-two-numbers.lfp'), 'utf8'));
  writeFileSync(join(dir, 'main.lfp'), JSON.stringify({ ...example, name: 'main' }));
  const proj = join(dir, 'Rig.lfproj');
  writeFileSync(proj, JSON.stringify({ format: 'labflow.project', version: 1, name: 'Rig', programs: ['main.lfp'], instruments: [] }));
  const { app, win } = await launch(join(dir, 'settings.json'), { LABFLOW_BUILD_SELF_APP: fakeLabFlowApp(fresh()) });
  try {
    await app.evaluate(({ shell }) => Object.assign(shell, { showItemInFolder: () => undefined }));
    await stubDialogs(app, { open: proj });
    await menu(app, 'File', 'Open Project…');
    await expect(win.locator('.lf-pt-name')).toHaveText('Rig');
    await menu(app, 'Tools', 'Build Application…');
    const dlg = win.getByRole('dialog', { name: 'Build Application' });
    await dlg.getByLabel('App name').fill('Rig Logger');
    await dlg.getByRole('button', { name: 'Build', exact: true }).click();
    const built = join(dir, 'builds', 'Rig Logger.app');
    await expect(win.getByTestId('build-status')).toHaveText(`Built ${built}`, { timeout: 30_000 });
    const manifest = JSON.parse(readFileSync(join(built, 'Contents', 'Resources', 'lf-app', 'app.json'), 'utf8'));
    expect(manifest).toMatchObject({ name: 'Rig Logger', main: 'main.lfp', bundleId: 'com.testflowinc.labflow.app.rig-logger' });
    expect(existsSync(join(built, 'Contents', 'Resources', 'lf-app', 'main.lfp'))).toBe(true);
    expect(() => execFileSync('codesign', ['-v', built])).not.toThrow();
  } finally {
    await app.close();
  }
});
