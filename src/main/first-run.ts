// First run: the bundled examples are copied to ~/Documents/LabFlow/Examples once, and
// add-two-numbers opens. A marker in ~/Library/Application Support/LabFlow keeps it to the first launch, so a
// user who deletes or moves the folder does not get it back. Files already in the folder are never replaced.
import { cp, mkdir, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { appDataDir } from './app-data';

export const FIRST_EXAMPLE = 'add-two-numbers.lfp';

export interface FirstRunResult {
  copied: boolean;
  /** ~/Documents/LabFlow/Examples */
  dest: string;
  /** The program to open now, or null. */
  open: string | null;
}

const exists = (p: string) => stat(p).then(() => true, () => false);

/** Packaged: `Contents/Resources/examples` (extraResources). From source: the repo's examples folder. */
export function bundledExamplesDir(o: { packaged: boolean; resourcesPath: string; appPath: string }): string {
  return o.packaged ? join(o.resourcesPath, 'examples') : join(o.appPath, 'examples');
}

export function firstRunMarker(home: string): string {
  return join(appDataDir({ home }), 'first-run.json');
}

export async function firstRun({ examplesSrc, home = homedir() }: { examplesSrc: string; home?: string }): Promise<FirstRunResult> {
  const dest = join(home, 'Documents', 'LabFlow', 'Examples');
  const marker = firstRunMarker(home);
  if (await exists(marker)) return { copied: false, dest, open: null };
  if (!(await exists(examplesSrc))) return { copied: false, dest, open: null };
  await mkdir(dest, { recursive: true });
  await cp(examplesSrc, dest, { recursive: true, force: false, errorOnExist: false });
  await mkdir(join(marker, '..'), { recursive: true });
  await writeFile(marker, JSON.stringify({ examplesCopiedTo: dest, at: new Date().toISOString() }) + '\n');
  const first = join(dest, FIRST_EXAMPLE);
  return { copied: true, dest, open: (await exists(first)) ? first : null };
}
