import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile } from '../../engine/compile';
import { NodeRegistry } from '../../engine/registry';
import { registerAll } from '../../engine/nodes';
import { run } from '../../engine/scheduler';
import { memIO } from '../../engine/test-fixtures';
import { parseClass, registerClassDocs } from '../model/classdoc';
import { parseProgram } from '../model/schema';
import type { ProgramDoc } from '../model/types';

const dir = resolve(__dirname, '../../../examples');
const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as { path: string; title: string; tags: string[]; description: string }[];
const reg = new NodeRegistry();
registerAll(reg);

function load(abs: string): ProgramDoc | undefined {
  if (abs.endsWith('.lfclass')) {
    // Class files (the sensor-classes example) load beside programs, as in a run's docs map.
    const c = parseClass(readFileSync(abs, 'utf8'));
    if (!c.ok) return undefined;
    registerClassDocs({ [abs]: c.doc });
    return c.doc as unknown as ProgramDoc;
  }
  const parsed = parseProgram(readFileSync(abs, 'utf8'));
  return parsed.ok ? parsed.doc : undefined;
}

describe('examples', () => {
  it('index.json lists every .lfp file, with a title, tags and a description', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.lfp')).sort();
    expect(index.map((e) => e.path).sort()).toEqual(files);
    for (const e of index) {
      expect(e.title.length, e.path).toBeGreaterThan(0);
      expect(e.tags.length, e.path).toBeGreaterThan(0);
      expect(e.description.length, e.path).toBeGreaterThan(20);
    }
  });

  it('there are at least 25 examples', () => {
    expect(index.length).toBeGreaterThanOrEqual(25);
  });

  it.each(index.map((e) => [e.path]))('every example in index.json compiles: %s', (path) => {
    const abs = join(dir, path);
    const parsed = parseProgram(readFileSync(abs, 'utf8'));
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
    const r = compile(abs, (p) => load(p), reg);
    expect(r.ok ? [] : r.errors.map((e) => e.message)).toEqual([]);
  });

  it('example text has no em dashes', () => {
    for (const e of index) expect(`${e.title} ${e.description}`).not.toMatch(/—/);
  });

  // The pure examples also run to the values their descriptions promise.
  it.each([
    ['add-two-numbers.lfp', 'sum', 5],
    ['temperature-convert.lfp', 'f', 77],
    ['list-statistics.lfp', 'osum', 16.5],
    ['for-loop-sum.lfp', 'total', 55],
    ['while-until-limit.lfp', 'count', 10],
    ['case-pass-fail.lfp', 'verdict', 'PASS'],
    ['state-machine.lfp', 'status', 'Done'],
    ['format-message.lfp', 'msg', 'Result: Vout = 3.31 V'],
    ['pid-simulation.lfp', 'resp', (v: unknown) => Array.isArray(v) && v.length === 100 && Math.abs((v as number[])[99] - 50) < 5],
    ['produce-then-consume.lfp', 'total', 35],
  ] as [string, string, unknown][])('%s runs and %s is right', async (file, item, expected) => {
    const abs = join(dir, file);
    const r = compile(abs, (p) => load(p), reg);
    if (!r.ok) throw new Error(r.errors.map((e) => e.message).join('\n'));
    const io = memIO();
    const res = await run(r.graph, io, 'help-example').done;
    expect(res.status).toBe('ok');
    const got = io.indicator(item, abs);
    if (typeof expected === 'function') expect((expected as (v: unknown) => boolean)(got), JSON.stringify(got)).toBe(true);
    else expect(got).toEqual(expected);
  });
});
