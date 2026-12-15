import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { baseDoc, node } from '../shared/model/test-fixtures';
import { parseProgram, serializeProgram } from '../shared/model/schema';
import type { ProgramDoc } from '../shared/model/types';
import { main } from './index';
import { runMergeDriver } from './merge-driver';

const run = promisify(execFile);
let dir = '';
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'lf-merge-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const withConst = (v: number): ProgramDoc => {
  const d = baseDoc();
  d.diagram.nodes.push(node('c1', 'const', 0, 0, { config: { type: { k: 'f64' }, value: v } }));
  return d;
};
async function files(base: ProgramDoc, ours: ProgramDoc, theirs: ProgramDoc): Promise<string[]> {
  const paths = ['base', 'ours', 'theirs'].map((n) => join(dir, `${n}.lfp`));
  await writeFile(paths[0], serializeProgram(base));
  await writeFile(paths[1], serializeProgram(ours));
  await writeFile(paths[2], serializeProgram(theirs));
  return paths;
}
const quiet = () => { const err: string[] = []; return { io: { out: () => {}, err: (s: string) => err.push(s) }, err }; };

describe('merge-driver exit codes', () => {
  it('exits 0 and writes the merge into %A when there are no conflicts', async () => {
    const base = withConst(1);
    const ours = structuredClone(base); ours.name = 'Ours';
    const theirs = structuredClone(base); theirs.diagram.nodes[3].config.value = 5;
    const [b, o, t] = await files(base, ours, theirs);
    expect(await runMergeDriver([b, o, t], quiet().io)).toBe(0);
    const merged = parseProgram(await readFile(o, 'utf8'));
    expect(merged.ok && merged.doc.name).toBe('Ours');
    expect(merged.ok && merged.doc.diagram.nodes[3].config.value).toBe(5);
  });

  it('exits 1 on a conflict, keeps ours in %A, and names the path', async () => {
    const base = withConst(1);
    const ours = withConst(2);
    const theirs = withConst(3);
    const [b, o, t] = await files(base, ours, theirs);
    const q = quiet();
    expect(await runMergeDriver([b, o, t], q.io)).toBe(1);
    const merged = parseProgram(await readFile(o, 'utf8'));
    expect(merged.ok && merged.doc.diagram.nodes[3].config.value).toBe(2);
    expect(q.err.join('')).toContain('diagram.nodes.c1.config.value');
  });

  it('exits 1 and leaves %A alone when a file is not a program', async () => {
    const [b, o, t] = await files(baseDoc(), baseDoc(), baseDoc());
    await writeFile(t, '{ nope');
    const before = await readFile(o, 'utf8');
    const q = quiet();
    expect(await runMergeDriver([b, o, t], q.io)).toBe(1);
    expect(await readFile(o, 'utf8')).toBe(before);
    expect(q.err.join('')).toContain('theirs');
  });

  it('merges two added files with no ancestor (empty base)', async () => {
    const [b, o, t] = await files(baseDoc(), baseDoc(), baseDoc());
    await writeFile(b, '');
    expect(await runMergeDriver([b, o, t], quiet().io)).toBe(0);
  });

  it('the router rejects unknown commands and missing arguments', async () => {
    expect(await main(['nope'], quiet().io)).toBe(1);
    expect(await main(['merge-driver', 'a'], quiet().io)).toBe(1);
    expect(await main([], quiet().io)).toBe(1);
  });

  it('node cli/lf.mjs merge-driver exits 0 then 1 as git would call it', async () => {
    const lf = resolve(__dirname, '../../cli/lf.mjs');
    const [b, o, t] = await files(withConst(1), withConst(1), withConst(4));
    const ok = await run(process.execPath, [lf, 'merge-driver', b, o, t]);
    expect(ok.stderr).toBe('');
    const [b2, o2, t2] = await files(withConst(1), withConst(2), withConst(3));
    await expect(run(process.execPath, [lf, 'merge-driver', b2, o2, t2])).rejects.toMatchObject({ code: 1 });
  }, 30_000);
});
