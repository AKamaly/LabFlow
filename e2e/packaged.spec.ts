// The packaged app, not the dev build. Build it first (LF_TEST_BUILD=1 keeps the --inspect fuse on, which
// Playwright's launch needs; a release build turns it off):
//   npm run build && LF_TEST_BUILD=1 npx electron-builder --config electron-builder.config.cjs --mac --arm64 --dir
// HOME points at a temp folder, so first run copies the examples there and never into the real ~/Documents.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';

const APP = resolve(__dirname, '../dist/mac-arm64/LabFlow.app');
const EXE = join(APP, 'Contents/MacOS/LabFlow');
const RES = join(APP, 'Contents/Resources');

test.skip(!existsSync(EXE), `No packaged app at ${EXE}. Run electron-builder --mac --arm64 --dir first.`);

let home = '';
let app: ElectronApplication | undefined;

test.beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'lf-packaged-home-'));
});
test.afterAll(() => {
  if (home) rmSync(home, { recursive: true, force: true });
});
/** Quits without the Save / Don't Save prompt (the tests edit panel values) and waits for the process to end. */
async function quit() {
  const a = app;
  app = undefined;
  if (!a) return;
  const proc = a.process();
  const exited = proc.exitCode !== null ? Promise.resolve() : new Promise<void>((r) => proc.once('exit', () => r()));
  await a.evaluate(({ app: x }) => x.exit(0)).catch(() => undefined);
  await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
  await a.close().catch(() => undefined);
}
test.afterEach(quit);

async function launch(args: string[] = []) {
  app = await electron.launch({ executablePath: EXE, args, env: { ...process.env, HOME: home } });
  return app;
}

/** Opens add-two-numbers, sets A=2 and B=3, runs it from the Run menu, and waits for Sum to show 5.000. */
async function runAddTwoNumbers(a: ElectronApplication, file: string) {
  const win = await a.firstWindow();
  expect(await win.evaluate((p) => window.lf.doc.open(p), file)).toMatchObject({ ok: true });
  await win.getByRole('radio', { name: 'Panel', exact: true }).click();
  const panel = win.getByTestId('panel-canvas');
  for (const [label, v] of [['A', '2'], ['B', '3']]) {
    const input = panel.getByLabel(label, { exact: true });
    await input.click();
    await input.fill(v);
    await input.press('Enter');
  }
  await expect(win.getByTestId('run-status')).toHaveText('Ready');
  await a.evaluate(({ Menu, BrowserWindow }) => {
    const run = Menu.getApplicationMenu()!.items.find((i) => i.label === 'Run')!.submenu!.items.find((i) => i.label === 'Run')!;
    run.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
  });
  await expect(panel.getByLabel('Sum', { exact: true })).toHaveValue('5.000', { timeout: 15_000 });
}

test('the bundle is ad-hoc signed and carries the identity, usage strings and examples', () => {
  const out = execFileSync('sh', ['-c', `codesign -dv "${APP}" 2>&1`], { encoding: 'utf8' });
  expect(out).toContain('Signature=adhoc');
  expect(out).toContain('Identifier=com.testflowinc.labflow');
  const plist = (key: string) => execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, join(APP, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
  expect(plist('CFBundleIdentifier')).toBe('com.testflowinc.labflow');
  expect(plist('CFBundleName')).toBe('LabFlow');
  expect(plist('NSCameraUsageDescription')).toMatch(/camera/);
  expect(plist('NSLocalNetworkUsageDescription')).toMatch(/instruments/);
  expect(existsSync(join(RES, 'examples/add-two-numbers.lfp'))).toBe(true);
  // File > New from Template reads <resources>/templates in a packaged build.
  expect(existsSync(join(RES, 'templates/worker.lftpl'))).toBe(true);
  expect(existsSync(join(RES, 'default_app.asar'))).toBe(false);
  // Native modules load from outside the asar.
  for (const m of ['koffi', 'usb', 'serialport', '@serialport/bindings-cpp', 'node-api-dotnet']) {
    expect(existsSync(join(RES, 'app.asar.unpacked/node_modules', m)), m).toBe(true);
  }
});

test('first run: title, examples folder, add-two-numbers runs to 5', async () => {
  const a = await launch();
  const win = await a.firstWindow();
  await win.waitForSelector('.lf-app');
  expect(await win.title()).toBe('LabFlow');
  expect(await a.evaluate(({ app: x }) => x.isPackaged)).toBe(true);

  const examples = join(home, 'Documents/LabFlow/Examples');
  await expect.poll(() => existsSync(join(examples, 'add-two-numbers.lfp')), { timeout: 10_000 }).toBe(true);
  expect(existsSync(join(examples, 'index.json'))).toBe(true);

  // First run opened add-two-numbers; opening it again just focuses it.
  await runAddTwoNumbers(a, join(examples, 'add-two-numbers.lfp'));
  await win.screenshot({ path: 'e2e/screenshots/packaged-add-two-numbers.png' });
});

test('second launch does not copy or open the examples again', async () => {
  const examples = join(home, 'Documents/LabFlow/Examples');
  rmSync(examples, { recursive: true, force: true });
  const a = await launch();
  const win = await a.firstWindow();
  await win.waitForSelector('.lf-app');
  await win.waitForTimeout(1000);
  expect(existsSync(examples)).toBe(false);
});

test('native.call loads koffi from app.asar.unpacked: libc strlen("abcd") is 4', async () => {
  const a = await launch();
  const win = await a.firstWindow();
  await win.waitForSelector('.lf-app');
  expect(await win.evaluate((p) => window.lf.doc.open(p), resolve(__dirname, 'fixtures/native-strlen.lfp'))).toMatchObject({ ok: true });
  await win.getByRole('radio', { name: 'Panel', exact: true }).click();
  await expect(win.getByTestId('run-status')).toHaveText('Ready');
  await a.evaluate(({ Menu, BrowserWindow }) => {
    const run = Menu.getApplicationMenu()!.items.find((i) => i.label === 'Run')!.submenu!.items.find((i) => i.label === 'Run')!;
    run.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
  });
  await expect(win.getByTestId('panel-canvas').getByLabel('Length', { exact: true })).toHaveValue('4.000', { timeout: 15_000 });
});

test('the arm64 dmg mounts, holds the ad-hoc signed app, and that copy runs add-two-numbers', async () => {
  const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')) as { version: string };
  const dmg = resolve(__dirname, `../dist/LabFlow-${pkg.version}-arm64.dmg`);
  test.skip(!existsSync(dmg), `No ${dmg}. Run node scripts/make-dmg.mjs arm64 first.`);
  const mount = mkdtempSync(join(tmpdir(), 'lf-dmg-mount-'));
  execFileSync('hdiutil', ['attach', dmg, '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount]);
  try {
    const mounted = join(mount, 'LabFlow.app');
    expect(execFileSync('sh', ['-c', `codesign -dv "${mounted}" 2>&1`], { encoding: 'utf8' })).toContain('Signature=adhoc');
    execFileSync('codesign', ['--verify', '--deep', '--strict', mounted]);
    expect(existsSync(join(mount, 'Applications'))).toBe(true);
    app = await electron.launch({ executablePath: join(mounted, 'Contents/MacOS/LabFlow'), env: { ...process.env, HOME: home } });
    await (await app.firstWindow()).waitForSelector('.lf-app');
    await runAddTwoNumbers(app, join(mounted, 'Contents/Resources/examples/add-two-numbers.lfp'));
  } finally {
    await quit();
    execFileSync('hdiutil', ['detach', mount, '-force']);
    rmSync(mount, { recursive: true, force: true });
  }
});

// ---- Standalone apps built from the packaged LabFlow ---------------------------------------------

test.describe('standalone apps', () => {
  let out = '';
  let built: Record<string, string> = {};
  test.beforeAll(async () => {
    const { buildApp, runCommand } = await import('../src/main/builder');
    out = mkdtempSync(join(tmpdir(), 'lf-built-'));
    const proj = join(out, 'proj');
    cpSync(resolve(__dirname, '../examples'), proj, { recursive: true });
    const project = { format: 'labflow.project' as const, version: 1 as const, name: 'Examples', programs: ['add-two-numbers.lfp', 'event-structure.lfp'], instruments: [],
      builds: [
        { name: 'Adder', title: 'Adder', main: 'add-two-numbers.lfp', packs: [], version: '1.0.0' },
        { name: 'Event Loop App', title: 'Event Loop App', main: 'event-structure.lfp', icon: 'icon.png', packs: [], version: '2.1.0' },
      ] };
    cpSync(resolve(__dirname, '../build/icon.png'), join(proj, 'icon.png'));
    writeFileSync(join(proj, 'examples.lfproj'), JSON.stringify(project));
    for (const b of project.builds) {
      built[b.name] = await buildApp(project, b, join(out, 'apps'), { selfApp: APP, projectPath: join(proj, 'examples.lfproj'), exec: runCommand });
    }
  });
  test.afterAll(() => {
    if (out) rmSync(out, { recursive: true, force: true });
    built = {};
  });

  test('the built app carries its own identity, lf-app and an ad-hoc signature', () => {
    const a = built['Event Loop App'];
    const plist = (key: string) => execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, join(a, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
    expect(plist('CFBundleIdentifier')).toBe('com.testflowinc.labflow.app.event-loop-app');
    expect(plist('CFBundleShortVersionString')).toBe('2.1.0');
    expect(plist('CFBundleDisplayName')).toBe('Event Loop App');
    expect(execFileSync('sh', ['-c', `codesign -dv "${a}" 2>&1`], { encoding: 'utf8' })).toContain('Signature=adhoc');
    execFileSync('codesign', ['--verify', '--deep', '--strict', a]);
    expect(existsSync(join(a, 'Contents/Resources/lf-app/event-structure.lfp'))).toBe(true);
    expect(existsSync(join(a, 'Contents/Resources/lf-app/add-two-numbers.lfp'))).toBe(false);
    expect(existsSync(join(a, 'Contents/Resources/examples'))).toBe(false);
  });

  test('add-two-numbers built as an app runs at launch and quits when it stops', () => {
    const exe = join(built['Adder'], 'Contents/MacOS/LabFlow');
    const t0 = Date.now();
    const r = spawnSync(exe, [], { env: { ...process.env, HOME: home }, timeout: 30_000 });
    expect(r.error).toBeUndefined();
    expect(r.status).toBe(0);
    expect(Date.now() - t0).toBeLessThan(30_000);
  });

  test('the event loop app shows only its panel, counts ticks, and Stop quits it', async () => {
    app = await electron.launch({ executablePath: join(built['Event Loop App'], 'Contents/MacOS/LabFlow'), env: { ...process.env, HOME: home } });
    const proc = app.process();
    const exited = new Promise<number | null>((r) => proc.once('exit', (code) => r(code)));
    const win = await app.firstWindow();
    await win.waitForSelector('[data-testid="runtime"]');
    expect(await win.locator('.lf-app').count()).toBe(0);
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle())).toBe('Event Loop App');
    const menu = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((i) => [i.label, i.submenu!.items.map((s) => s.label)]));
    expect(menu).toEqual([['Event Loop App', ['Quit Event Loop App']]]);
    const ticks = win.getByTestId('panel-canvas').getByLabel('Ticks', { exact: true });
    await expect.poll(async () => Number(await ticks.inputValue()), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
    await win.screenshot({ path: 'e2e/screenshots/built-app-runtime.png' });
    await win.getByTestId('panel-canvas').getByRole('button', { name: 'Stop' }).click();
    expect(await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 15_000))])).toBe(0);
    app = undefined;
  });
});
