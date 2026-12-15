import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bundledExamplesDir, firstRun, firstRunMarker, FIRST_EXAMPLE } from './first-run';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'lf-first-run-'));
  dirs.push(d);
  return d;
};
// The marker lives in the data folder under the test's home: on Windows and Linux that folder comes from APPDATA or
// XDG_CONFIG_HOME when set, which would put it in the runner's real profile and leak between tests.
beforeEach(() => {
  vi.stubEnv('APPDATA', '');
  vi.stubEnv('XDG_CONFIG_HOME', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function fakeExamples(root: string): string {
  const src = join(root, 'examples');
  mkdirSync(join(src, 'classes'), { recursive: true });
  writeFileSync(join(src, FIRST_EXAMPLE), '{"a":1}');
  writeFileSync(join(src, 'index.json'), '[]');
  writeFileSync(join(src, 'classes', 'Sensor.lfclass'), '{}');
  return src;
}

describe('first run', () => {
  it('copies the examples to ~/Documents/LabFlow/Examples once and opens add-two-numbers', async () => {
    const home = tmp();
    const src = fakeExamples(tmp());
    const r = await firstRun({ examplesSrc: src, home });
    const dest = join(home, 'Documents', 'LabFlow', 'Examples');
    expect(r).toEqual({ copied: true, dest, open: join(dest, FIRST_EXAMPLE) });
    expect(readFileSync(join(dest, FIRST_EXAMPLE), 'utf8')).toBe('{"a":1}');
    expect(existsSync(join(dest, 'classes', 'Sensor.lfclass'))).toBe(true);
    expect(firstRunMarker(home).startsWith(home)).toBe(true);
    expect(existsSync(firstRunMarker(home))).toBe(true);
    if (process.platform === 'darwin') expect(existsSync(join(home, 'Library', 'Application Support', 'LabFlow', 'first-run.json'))).toBe(true);
  });

  it('does nothing on the second launch, even when the user deleted the folder', async () => {
    const home = tmp();
    const src = fakeExamples(tmp());
    await firstRun({ examplesSrc: src, home });
    rmSync(join(home, 'Documents', 'LabFlow', 'Examples'), { recursive: true });
    expect(await firstRun({ examplesSrc: src, home })).toEqual({ copied: false, dest: join(home, 'Documents', 'LabFlow', 'Examples'), open: null });
    expect(existsSync(join(home, 'Documents', 'LabFlow', 'Examples'))).toBe(false);
  });

  it('never overwrites a file the user already has there', async () => {
    const home = tmp();
    const src = fakeExamples(tmp());
    const dest = join(home, 'Documents', 'LabFlow', 'Examples');
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, FIRST_EXAMPLE), 'mine');
    await firstRun({ examplesSrc: src, home });
    expect(readFileSync(join(dest, FIRST_EXAMPLE), 'utf8')).toBe('mine');
    expect(existsSync(join(dest, 'index.json'))).toBe(true);
  });

  it('is a no-op with no bundled examples (a dev checkout without them)', async () => {
    const home = tmp();
    expect(await firstRun({ examplesSrc: join(home, 'nope'), home })).toMatchObject({ copied: false, open: null });
  });

  it('finds the bundled examples in Resources when packaged and in the repo from source', () => {
    expect(bundledExamplesDir({ packaged: true, resourcesPath: '/A/LabFlow.app/Contents/Resources', appPath: '/x' }))
      .toBe(join('/A/LabFlow.app/Contents/Resources', 'examples'));
    expect(bundledExamplesDir({ packaged: false, resourcesPath: '/r', appPath: '/repo' })).toBe(join('/repo', 'examples'));
  });
});
