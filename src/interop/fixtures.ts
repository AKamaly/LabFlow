// Licensed fixtures (docs/interop/fixtures): listing and decoding. None are collected while docs/interop/LEGAL.md is
// pending, so the coverage script and the scoreboard report "0 fixtures (pending legal)".
// Layout: docs/interop/fixtures/<name>/<name>.vi (or .ctl) plus SOURCE.md, and the recorded outputs in
// docs/interop/fixtures/<name>.expected.json: { "inputs": { label: value }, "outputs": { label: value }, "knownUnmapped": [] }.
//
// LabVIEW is a trademark of National Instruments.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { decodeViFile, type DecodedVi } from './decoded';
import type { FidelityCase } from './fidelity';
import type { InteropProfile } from './format';

export const PENDING_LEGAL = 'pending legal';

export interface FixtureFile { name: string; file: string; expectedFile?: string }

/** Every fixture file: one .vi or .ctl per fixture folder, in name order. */
export function listFixtures(dir: string): FixtureFile[] {
  if (!existsSync(dir)) return [];
  const out: FixtureFile[] = [];
  for (const name of readdirSync(dir).sort()) {
    const folder = join(dir, name);
    if (!statSync(folder).isDirectory()) continue;
    for (const f of readdirSync(folder).sort()) {
      if (!/\.(vi|ctl)$/i.test(f)) continue;
      const expected = [join(dir, `${name}.expected.json`), join(folder, `${name}.expected.json`)].find((p) => existsSync(p));
      out.push({ name, file: join(folder, f), ...(expected ? { expectedFile: expected } : {}) });
    }
  }
  return out;
}

export interface LoadedFixture { fixture: FixtureFile; vi?: DecodedVi; error?: string }

export function loadFixture(fx: FixtureFile, profile?: InteropProfile): LoadedFixture {
  try {
    return { fixture: fx, vi: decodeViFile(new Uint8Array(readFileSync(fx.file)), { profile }) };
  } catch (e) {
    return { fixture: fx, error: (e as Error).message };
  }
}

/** A fixture as a fidelity case, with its recorded inputs and outputs when they exist. */
export function fixtureCase(l: LoadedFixture & { vi: DecodedVi }): FidelityCase {
  const c: FidelityCase = { name: l.fixture.name, vis: [l.vi] };
  if (l.fixture.expectedFile) {
    const rec = JSON.parse(readFileSync(l.fixture.expectedFile, 'utf8')) as { inputs?: Record<string, unknown>; outputs?: Record<string, unknown>; knownUnmapped?: string[] };
    c.inputs = rec.inputs ?? {};
    if (rec.outputs) c.expected = rec.outputs;
    if (rec.knownUnmapped) c.knownUnmapped = rec.knownUnmapped;
  }
  return c;
}
