import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile } from '../engine/compile';
import { NodeRegistry } from '../engine/registry';
import { registerAll } from '../engine/nodes/index';
import { serializeGlobals } from '../shared/model/globals';
import { newProgram, serializeProgram } from '../shared/model/schema';
import { ProgramBuilder } from '../engine/test-fixtures';
import { makeDocResolver, readProgramSync } from './run-docs';
import { runContext } from './run-context';

describe('run context (merged lanes: classes, poly, globals, libraries)', () => {
  it('reads .lfpoly and .lfclass documents beside programs', () => {
    const files: Record<string, string> = {
      '/p/add.lfpoly': JSON.stringify({ format: 'labflow.poly', version: 1, name: 'Add', description: '', instances: [{ path: 'a.lfp', label: 'num' }] }),
      '/p/a.lfp': serializeProgram(newProgram('A')),
      '/p/bad.lfpoly': '{"format":"x"}',
    };
    const read = (p: string) => {
      if (!(p in files)) throw new Error('missing');
      return files[p];
    };
    expect(readProgramSync('/p/add.lfpoly', read)).toMatchObject({ format: 'labflow.poly', name: 'Add' });
    expect(readProgramSync('/p/a.lfp', read)?.name).toBe('A');
    expect(readProgramSync('/p/bad.lfpoly', read)).toBeUndefined();
  });

  it('records the docs and shared values the compile read, and the project library versions', () => {
    const reg = new NodeRegistry();
    registerAll(reg);
    const gText = serializeGlobals({ format: 'labflow.globals', version: 1, values: [{ name: 'limit', type: { k: 'f64' }, value: 3 }] });
    const root = new ProgramBuilder().node('g', 'global.read', { file: 'shared.lfglobals', name: 'limit' }).indicator('out').wire('g.value', 'out.value').doc;
    const files: Record<string, string> = { '/p/shared.lfglobals': gText };
    const ctx = runContext(makeDocResolver(new Map([['/p/main.lfp', root]])), reg,
      { doc: { format: 'labflow.project', version: 1, name: 'P', programs: [], instruments: [], libraries: [{ path: 'libs/u.lfpack-lib', version: '1.2.0' }] }, path: '/p/p.lfproj' } as never,
      { readText: (p) => files[p], readBytes: () => undefined });
    const r = compile('/p/main.lfp', ctx.getDoc, reg, ctx.options);
    expect(r.ok ? 'ok' : r.errors.map((e) => e.message)).toBe('ok');
    expect(Object.keys(ctx.docs())).toEqual(['/p/main.lfp']);
    expect(ctx.globals()['/p/shared.lfglobals']?.values[0].name).toBe('limit');
    expect(ctx.libraries()).toEqual({ [resolve('/p/libs/u.lfpack-lib')]: '1.2.0' });
  });
});
