// The packaged Windows app (dist/win-unpacked), run by the Windows CI job. Build it first (LF_TEST_BUILD=1 keeps the
// --inspect fuse on, which Playwright's launch needs; a release build turns it off):
//   npm run build && LF_TEST_BUILD=1 npx electron-builder --config electron-builder.config.cjs --win --x64 --dir
// USERPROFILE, HOME and APPDATA point at a temp folder, so first run copies the examples there, and settings and the
// first-run marker stay out of the runner's real profile. Skipped anywhere but Windows.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const DIR = resolve(__dirname, '../dist/win-unpacked');
const EXE = join(DIR, 'LabFlow.exe');
const RES = join(DIR, 'resources');
const UNPACKED = join(RES, 'app.asar.unpacked', 'node_modules');

// CI sets LF_REQUIRE_PACKAGED, so a missing build fails there instead of skipping.
test.skip(process.platform !== 'win32' || (!existsSync(EXE) && !process.env.LF_REQUIRE_PACKAGED),
  `Windows only, with a packaged app at ${EXE}. Run electron-builder --win --x64 --dir first.`);

let home = '';
let app: ElectronApplication | undefined;
const env = () => ({ ...process.env, HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming') });

test.beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'lf-packaged-win-'));
  mkdirSync(join(home, 'AppData', 'Roaming'), { recursive: true });
});
test.afterAll(() => {
  if (home) rmSync(home, { recursive: true, force: true });
});

/** Quits without the Save / Don't Save prompt and waits for the process to end. */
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

/**
 * The first-run marker in this home (src/main/first-run.ts), written so a launch does not copy the examples and open
 * add-two-numbers over the program a test opens. Playwright starts a new worker (and so a new home) after a failed
 * test, so the tests after one must not depend on the first-run test having run in the same home.
 */
function skipFirstRun() {
  const dir = join(home, 'AppData', 'Roaming', 'LabFlow');
  mkdirSync(dir, { recursive: true });
  const marker = join(dir, 'first-run.json');
  if (!existsSync(marker)) writeFileSync(marker, JSON.stringify({ examplesCopiedTo: '', at: new Date().toISOString() }) + '\n');
}

async function launch(args: string[] = [], o: { firstRun?: boolean } = {}): Promise<{ a: ElectronApplication; win: Page }> {
  if (!o.firstRun) skipFirstRun();
  app = await electron.launch({ executablePath: EXE, args, env: env() });
  const win = await app.firstWindow();
  await win.waitForSelector('.lf-app');
  return { a: app, win };
}

/** Opens (or focuses) a program, runs it from the Run menu, and waits for an indicator's value. */
async function runProgram(a: ElectronApplication, win: Page, file: string, indicator: string, value: string) {
  expect(await win.evaluate((p) => window.lf.doc.open(p), file)).toMatchObject({ ok: true });
  await win.getByRole('radio', { name: 'Panel', exact: true }).click();
  await expect(win.getByTestId('run-status')).toHaveText('Ready');
  await a.evaluate(({ Menu, BrowserWindow }) => {
    const run = Menu.getApplicationMenu()!.items.find((i) => i.label === 'Run')!.submenu!.items.find((i) => i.label === 'Run')!;
    run.click(undefined, BrowserWindow.getAllWindows()[0], BrowserWindow.getAllWindows()[0].webContents);
  });
  await expect(win.getByTestId('panel-canvas').getByLabel(indicator, { exact: true })).toHaveValue(value, { timeout: 20_000 });
}

const openPaths = (win: Page) => win.evaluate(async () => (await window.lf.doc.list()).map((d) => d.path));

test('the folder carries koffi, the native modules and examples', () => {
  // Staged by scripts/before-pack.cjs from the lockfile's exact win32-x64 packages (they are never in a Mac's node_modules).
  const { requiredWinFiles } = createRequire(__filename)('../scripts/win-natives.cjs') as { requiredWinFiles(res: string): string[] };
  for (const f of requiredWinFiles(RES)) expect(existsSync(f), f).toBe(true);
  for (const p of ['koffi', 'usb/prebuilds/win32-x64', 'serialport', '@serialport/bindings-cpp/prebuilds/win32-x64', 'node-api-dotnet/win-x64']) {
    expect(existsSync(join(UNPACKED, ...p.split('/'))), p).toBe(true);
  }
  expect(existsSync(join(RES, 'examples', 'add-two-numbers.lfp'))).toBe(true);
  expect(existsSync(join(RES, 'templates', 'worker.lftpl'))).toBe(true);
  expect(existsSync(join(RES, 'default_app.asar'))).toBe(false);
});

test('first run: title, examples in Documents, the system frame and menu bar, add-two-numbers runs to 5', async () => {
  const { a, win } = await launch([], { firstRun: true });
  expect(await a.evaluate(({ app: x }) => x.isPackaged)).toBe(true);

  const examples = join(home, 'Documents', 'LabFlow', 'Examples');
  await expect.poll(() => existsSync(join(examples, 'add-two-numbers.lfp')), { timeout: 15_000 }).toBe(true);
  // The window is titled LabFlow until first run opens add-two-numbers, then by the program.
  await expect.poll(() => win.title(), { timeout: 15_000 }).toBe('Add Two Numbers - LabFlow');

  // Windows keeps the system frame (minimise, maximise, close) and the menu bar; no Mac app menu, File ends with Exit.
  expect(await a.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMenuBarVisible())).toBe(true);
  const menu = await a.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((i) => ({ label: i.label, items: i.submenu?.items.filter((s) => s.type !== 'separator').map((s) => s.label) ?? [] })));
  expect(menu.map((m) => m.label)).not.toContain('LabFlow');
  expect(menu.find((m) => m.label === 'File')?.items.at(-1)).toBe('Exit');
  // No traffic-light gap at the left of the title bar, and Sign up sits fully inside the window.
  expect(await win.evaluate(() => getComputedStyle(document.querySelector('.lf-titlebar')!).paddingLeft)).toBe('8px');
  const signUp = win.getByTestId('topbar-sign-up');
  await expect(signUp).toBeVisible({ timeout: 15_000 });
  const box = (await signUp.boundingBox())!;
  const width = await win.evaluate(() => window.innerWidth);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);

  await runProgram(a, win, join(examples, 'add-two-numbers.lfp'), 'Sum', '5.000');
  await win.screenshot({ path: 'e2e/screenshots/packaged-win-add-two-numbers.png' });
});

test('second launch does not copy or open the examples again', async () => {
  const examples = join(home, 'Documents', 'LabFlow', 'Examples');
  rmSync(examples, { recursive: true, force: true });
  const { win } = await launch([], { firstRun: true });
  await win.waitForTimeout(1000);
  expect(existsSync(examples)).toBe(false);
});

test.describe('programs on Windows paths', () => {
  let work = '';
  let main = '';
  test.beforeAll(() => {
    // A space in the folder, a subprogram in a subfolder: the caller finds lib\add.lfp beside itself.
    work = join(home, 'My Programs');
    mkdirSync(join(work, 'lib'), { recursive: true });
    cpSync(resolve(__dirname, '../examples/add-two-numbers.lfp'), join(work, 'lib', 'add.lfp'));
    const num = (id: string, role: 'control' | 'indicator', label: string, value: number, y: number) =>
      ({ id, kind: 'numeric', role, label, showLabel: true, x: 40, y, w: 112, h: 28, type: { k: 'f64' }, value, props: {} });
    const node = (id: string, kind: string, config: Record<string, unknown>) => ({ id, kind, x: 0, y: 0, config });
    const wire = (id: string, from: [string, string], to: [string, string]) => ({ id, from: { node: from[0], port: from[1] }, to: { node: to[0], port: to[1] } });
    main = join(work, 'main.lfp');
    writeFileSync(main, JSON.stringify({
      format: 'labflow.program', version: 1, id: 'e2e-win-main', name: 'Main', description: 'Calls lib/add.lfp.',
      panel: { width: 400, height: 240, items: [num('x', 'control', 'X', 2, 40), num('y', 'control', 'Y', 3, 90), num('total', 'indicator', 'Total', 0, 140)] },
      diagram: {
        nodes: [node('x', 'terminal', { item: 'x' }), node('y', 'terminal', { item: 'y' }), node('add', 'sub', { path: 'lib/add.lfp' }), node('total', 'terminal', { item: 'total' })],
        wires: [wire('w1', ['x', 'value'], ['add', 'in:a']), wire('w2', ['y', 'value'], ['add', 'in:b']), wire('w3', ['add', 'out:sum'], ['total', 'value'])],
        notes: [],
      },
      connector: { inputs: [], outputs: ['total'] },
      icon: { text: 'main', glyph: 'none' },
    }, null, 2));
  });

  test('a file on the command line opens, calls its subprogram, and saves in place with a .bak', async () => {
    const { a, win } = await launch([main]);
    await expect.poll(() => openPaths(win), { timeout: 15_000 }).toContain(main);
    await runProgram(a, win, main, 'Total', '5.000');
    const id = await win.evaluate(async (p) => (await window.lf.doc.list()).find((d) => d.path === p)!.docId, main);
    expect(await win.evaluate((d) => window.lf.doc.save(d), id)).toMatchObject({ ok: true, value: main });
    expect(existsSync(`${main}.bak`)).toBe(true);
    expect(JSON.parse(readFileSync(main, 'utf8'))).toMatchObject({ format: 'labflow.program', version: 1, name: 'Main' });
  });

  test('a second launch with a file hands it to the running LabFlow and quits', async () => {
    const { win } = await launch();
    const second = spawn(EXE, [main], { env: env(), stdio: 'ignore' });
    const code = await Promise.race([new Promise<number | null>((r) => second.once('exit', (c) => r(c))), new Promise<string>((r) => setTimeout(() => r('timeout'), 20_000))]);
    if (code === 'timeout') second.kill();
    expect(code).toBe(0);
    await expect.poll(() => openPaths(win), { timeout: 15_000 }).toContain(main);
  });
});

test('native.call loads koffi and calls strlen in the C runtime (msvcrt): "abcd" is 4', async () => {
  const { a, win } = await launch();
  await runProgram(a, win, resolve(__dirname, 'fixtures/native-strlen.lfp'), 'Length', '4.000');
});

test.describe('standalone apps', () => {
  let out = '';
  let adder = '';
  test.beforeAll(async () => {
    const { buildApp, runCommand } = await import('../src/main/builder');
    out = mkdtempSync(join(tmpdir(), 'lf-built-win-'));
    const proj = join(out, 'proj');
    cpSync(resolve(__dirname, '../examples'), proj, { recursive: true });
    const project = { format: 'labflow.project' as const, version: 1 as const, name: 'Examples', programs: ['add-two-numbers.lfp'], instruments: [],
      builds: [{ name: 'Adder', title: 'Adder', main: 'add-two-numbers.lfp', packs: [], version: '1.0.0' }] };
    writeFileSync(join(proj, 'examples.lfproj'), JSON.stringify(project));
    adder = await buildApp(project, project.builds[0], join(out, 'apps'),
      { selfApp: DIR, projectPath: join(proj, 'examples.lfproj'), exec: runCommand, platform: 'win32' });
  });
  test.afterAll(() => {
    if (out) rmSync(out, { recursive: true, force: true });
  });

  test('the built folder has its own exe and lf-app, and no examples', () => {
    expect(existsSync(join(adder, 'Adder.exe'))).toBe(true);
    expect(existsSync(join(adder, 'LabFlow.exe'))).toBe(false);
    expect(existsSync(join(adder, 'resources', 'lf-app', 'app.json'))).toBe(true);
    expect(existsSync(join(adder, 'resources', 'lf-app', 'add-two-numbers.lfp'))).toBe(true);
    expect(existsSync(join(adder, 'resources', 'examples'))).toBe(false);
  });

  test('add-two-numbers built as an app runs at launch and quits when it stops', async () => {
    // Launched through Playwright (the copy keeps the test build's inspect fuse), so a run that does not end shows
    // what the app has on screen instead of only a timeout.
    const a = await electron.launch({ executablePath: join(adder, 'Adder.exe'), env: env() });
    const proc = a.process();
    let log = '';
    proc.stdout?.on('data', (d: Buffer) => { log += d.toString(); });
    proc.stderr?.on('data', (d: Buffer) => { log += d.toString(); });
    const exited = proc.exitCode !== null ? Promise.resolve(proc.exitCode) : new Promise<number | null>((r) => proc.once('exit', (c) => r(c)));
    const code = await Promise.race([exited, new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 30_000))]);
    if (code === 'timeout') {
      const within = <T,>(p: Promise<T>) => Promise.race([p, new Promise<string>((r) => setTimeout(() => r('(no answer)'), 5000))]).catch((e: unknown) => String(e));
      const page = a.windows()[0];
      const text = page ? await within(page.evaluate(() => document.body.innerText)) : '(no window)';
      if (page) await within(page.screenshot({ path: 'e2e/screenshots/packaged-win-built-app-timeout.png' }));
      await a.close().catch(() => undefined);
      throw new Error(`Adder.exe did not quit within 30 s.\nWindow text:\n${String(text).slice(0, 2000)}\nOutput:\n${log.slice(-4000)}`);
    }
    expect(code, log).toBe(0);
  });
});
