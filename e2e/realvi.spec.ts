// Real public LabVIEW files in the app: copy a VI from public-vis/ (outside the repo) to a temporary
// folder, import it through the shell's Import from LabVIEW call, open the translated program, set its controls,
// run it in the engine process and read the indicators. Skipped when public-vis/ is absent.
//
// LabVIEW is a trademark of National Instruments.
import { copyFileSync, existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const PUBLIC = process.env['LABFLOW_PUBLIC_VIS'] ?? join(__dirname, '../../public-vis');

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

interface Case { file: string; inputs: [string, string][]; outputs: [string, string][]; shot: string }
const CASES: Case[] = [
  { file: 'EasonNYC__NASA-Robot-2014-Labview/Battery Percentage (SubVI).vi', shot: 'realvi-battery',
    inputs: [['Min Battery Voltage', '10'], ['Max Battery Voltage', '14'], ['Battery Voltage', '12']], outputs: [['Battery Percent Remaining', '50']] },
  { file: 'rcpacini__LabVIEW-Hashlib/Source/reverse_bits.vi', shot: 'realvi-reverse-bits',
    inputs: [['U8 Bits in', '6']], outputs: [['Reversed Bits U8 out', '96']] },
  { file: 'emilybache__Parrot-Refactoring-Kata/LabVIEW/Parrot/Load Factor.vi', shot: 'realvi-load-factor',
    inputs: [], outputs: [['Load Factor', '9']] },
  { file: 'SoftwareMinimalist__Tree-Map-API/Source/Utility/Build Node Path.vi', shot: 'realvi-node-path',
    inputs: [['Parent Path', 'root'], ['Node Name', 'leaf']], outputs: [['Node Path', 'root\\leaf']] },
];

for (const c of CASES) {
  test(`imports, opens and runs ${basename(c.file)}`, async () => {
    test.skip(!existsSync(join(PUBLIC, c.file)), 'public-vis/ is not here');
    const src = mkdtempSync(join(tmpdir(), 'lf-realvi-'));
    const copy = join(src, basename(c.file));
    copyFileSync(join(PUBLIC, c.file), copy);
    const { app, win } = await launch();
    try {
      const r = await win.evaluate((p) => window.lf.importLabview.run(p), copy);
      expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
      const outDir = (r as { ok: true; value: { outDir: string } }).value.outDir;
      const lfp = join(outDir, (readdirSync(outDir, { recursive: true }) as string[]).find((f) => f.endsWith('.lfp'))!);
      const opened = await win.evaluate((p) => window.lf.doc.open(p), lfp);
      expect(opened, JSON.stringify(opened)).toMatchObject({ ok: true });
      await win.waitForSelector('.react-flow__node');
      await menu(app, 'View', 'Split View');
      const panel = win.getByTestId('panel-canvas');
      for (const [label, v] of c.inputs) {
        const input = panel.getByLabel(label, { exact: true });
        await input.click();
        await input.fill(v);
        await input.press(/^-?[\d.]+$/.test(v) ? 'Enter' : 'Tab');
      }
      await win.waitForTimeout(500); // let the last control edit reach the document before the run reads it
      await menu(app, 'Run', 'Run');
      for (const [label, want] of c.outputs) {
        const out = panel.getByLabel(label, { exact: true });
        const read = async () => {
          const v = await out.inputValue();
          return /^-?[\d.]+$/.test(want) && v !== '' ? String(Number(v)) : v;
        };
        await expect.poll(read, { timeout: 10_000 }).toBe(want);
      }
      await expect(win.getByTestId('run-status')).toHaveText('Ready');
      await menu(app, 'View', 'Zoom to Fit');
      await win.waitForTimeout(300);
      await win.screenshot({ path: `e2e/screenshots/${c.shot}.png` });
    } finally {
      await app.close();
    }
  });
}
