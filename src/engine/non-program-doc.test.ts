// I6 of the final engine review: a call to a document that is not a program is a compile error, and the engine
// server always answers a run request with started and finished, even when something throws while starting.
import { describe, expect, it } from 'vitest';
import type { EngineEvent } from './protocol';
import { createEngineServer } from './server';
import { compileDocs, diagram, errorsOf, node, program } from './structures/test-docs';

const poly = { format: 'labflow.poly', version: 1, name: 'Many', description: '', instances: [] };

describe('calls to non-program documents (I6)', () => {
  it('a sub node aimed at a .lfpoly doc is a compile error, not a TypeError', () => {
    const main = program('main', [], diagram([node('s', 'sub', { path: 'x.lfpoly' })], []));
    const c = compileDocs('/a/main.lfp', { '/a/main.lfp': main, '/a/x.lfpoly': poly });
    expect(c.ok).toBe(false);
    expect(!c.ok && c.errors[0].code).toBe('missing-subprogram');
    expect(errorsOf(c)[0]).toMatch(/\/a\/x\.lfpoly is not a program/);
  });

  it('Start Program and Wait for Job aimed at a non-program doc are compile errors', () => {
    const main = program('main', [], diagram([node('st', 'prog.start', { path: 'x.lfpoly' })], []));
    const c = compileDocs('/a/main.lfp', { '/a/main.lfp': main, '/a/x.lfpoly': poly });
    expect(errorsOf(c)[0]).toMatch(/\/a\/x\.lfpoly is not a program/);
  });

  it('a root that is not a program is a compile error', () => {
    const c = compileDocs('/a/x.lfpoly', { '/a/x.lfpoly': poly });
    expect(errorsOf(c)[0]).toMatch(/is not a program/);
  });

  it('the engine server posts started and finished (error) for that run', async () => {
    const events: EngineEvent[] = [];
    const s = createEngineServer((e) => events.push(e));
    const main = program('main', [], diagram([node('s', 'sub', { path: 'x.lfpoly' })], []));
    s.handle({ t: 'run', runId: 'r1', root: '/a/main.lfp', docs: { '/a/main.lfp': main, '/a/x.lfpoly': poly as never }, controls: {}, aliases: {} });
    const fin = events.find((e) => e.t === 'finished') as Extract<EngineEvent, { t: 'finished' }> | undefined;
    expect(events.some((e) => e.t === 'started')).toBe(true);
    expect(fin?.result.status).toBe('error');
  });

  it('the engine server posts finished even when starting the run throws', async () => {
    const events: EngineEvent[] = [];
    const s = createEngineServer((e) => events.push(e), { applySecrets: () => { throw new Error('keychain locked'); } });
    const main = program('main', [], diagram([], []));
    expect(() => s.handle({ t: 'run', runId: 'r2', root: '/a/main.lfp', docs: { '/a/main.lfp': main }, controls: {}, aliases: {} }))
      .not.toThrow();
    const fin = events.find((e) => e.t === 'finished') as Extract<EngineEvent, { t: 'finished' }> | undefined;
    expect(events.some((e) => e.t === 'started')).toBe(true);
    expect(fin?.result.status).toBe('error');
    expect(fin?.result.error?.message).toContain('keychain locked');
  });
});
