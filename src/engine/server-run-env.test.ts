// Shell integration 2 (I2 run cleanup, I6 DB aliases, I13 bridge tokens, I14 plain values, I21 coalescing,
// I22 typedefs, seed): what the engine server does around a run.
import { describe, expect, it } from 'vitest';
import { createEngineServer } from './server';
import type { EngineEvent, EngineRequest } from './protocol';
import type { NodeDef, SessionPoolLike } from './registry';
import { F64, ProgramBuilder, fakeRegistry, noSessions, within } from './test-fixtures';
import { AttrTable, makeVariant } from '../shared/types/variant';
import type { RunSecrets } from './run-env';

const ROOT = '/p/main.lfp';

const block: NodeDef = {
  kind: 'test.block', title: 'Block', category: 'Program', aliases: [], glyph: 'B', effects: 'pure', doc: 'Waits until aborted (test fake).',
  inputs: [], outputs: [{ id: 'v', label: 'v', type: F64 }],
  evaluate: (_i, ctx) => new Promise((_r, reject) => ctx.signal.addEventListener('abort', () => reject(new Error('aborted')))),
};
const rnd: NodeDef = {
  kind: 'test.rnd', title: 'Rnd', category: 'Program', aliases: [], glyph: 'R', effects: 'pure', doc: 'A random number (test fake).',
  inputs: [], outputs: [{ id: 'v', label: 'v', type: F64 }],
  evaluate: (_i, ctx) => ({ v: ctx.random() }),
};
const variant: NodeDef = {
  kind: 'test.var', title: 'Var', category: 'Program', aliases: [], glyph: 'V', effects: 'pure', doc: 'A variant with an attribute (test fake).',
  inputs: [], outputs: [{ id: 'v', label: 'v', type: { k: 'variant' } }],
  evaluate: () => ({ v: makeVariant({ k: 'f64' }, 4, AttrTable.from({ unit: 'V' })) }),
};

function server(deps: Parameters<typeof createEngineServer>[1] = {}) {
  const events: EngineEvent[] = [];
  const waiters: (() => void)[] = [];
  const s = createEngineServer((e) => {
    events.push(e);
    for (const w of waiters.splice(0)) w();
  }, { registry: fakeRegistry([block, rnd, variant]), ...deps });
  const finished = (runId = 'r1') => new Promise<Extract<EngineEvent, { t: 'finished' }>>((resolve) => {
    const check = () => {
      const hit = events.find((e) => e.t === 'finished' && e.runId === runId);
      if (hit) resolve(hit as Extract<EngineEvent, { t: 'finished' }>);
      else waiters.push(check);
    };
    check();
  });
  return { s, events, finished };
}

const runReq = (doc: ReturnType<ProgramBuilder['node']>['doc'], extra: Partial<Extract<EngineRequest, { t: 'run' }>> = {}): EngineRequest =>
  ({ t: 'run', runId: 'r1', root: ROOT, docs: { [ROOT]: doc }, controls: { [ROOT]: {} }, aliases: {}, ...extra });

describe('engine server run environment', () => {
  it('closes the run resources with the run id and its session pool when a run ends', async () => {
    const calls: { runId: string; pool: SessionPoolLike }[] = [];
    const pool = noSessions();
    const { s, finished } = server({ sessions: () => pool, cleanup: async (runId, p) => { calls.push({ runId, pool: p }); return []; } });
    s.handle(runReq(new ProgramBuilder().node('r', 'test.rnd').indicator('out').wire('r.v', 'out.value').doc));
    await within(1000, finished());
    expect(calls).toEqual([{ runId: 'r1', pool }]);
  });

  it('closes the run resources right away on abort, and again (harmlessly) when the run ends', async () => {
    const calls: string[] = [];
    const { s, finished } = server({ cleanup: async (runId) => { calls.push(runId); return []; } });
    s.handle(runReq(new ProgramBuilder().node('b', 'test.block').doc));
    await new Promise((r) => setTimeout(r, 20));
    s.handle({ t: 'abort', runId: 'r1' });
    expect(calls).toEqual(['r1']);
    const f = await within(1000, finished());
    expect(f.result.status).toBe('aborted');
    expect(calls).toEqual(['r1', 'r1']);
  });

  it('logs cleanup failures without failing the run', async () => {
    const { s, events, finished } = server({ cleanup: async () => ['The Modbus client did not close.'] });
    s.handle(runReq(new ProgramBuilder().node('r', 'test.rnd').doc));
    const f = await within(1000, finished());
    expect(f.result.status).toBe('ok');
    expect(events).toContainEqual({ t: 'log', runId: 'r1', text: 'Cleanup: The Modbus client did not close.' });
  });

  it('passes the request seed to the run, so a seeded run repeats its random numbers', async () => {
    const doc = new ProgramBuilder().node('r', 'test.rnd').indicator('out').wire('r.v', 'out.value').doc;
    const a = server();
    a.s.handle(runReq(doc, { seed: 42 }));
    const fa = await within(1000, a.finished());
    const b = server();
    b.s.handle(runReq(doc, { runId: 'other', seed: 42 }));
    const fb = await within(1000, b.finished('other'));
    expect(fa.indicators[ROOT]['out']).toBe(fb.indicators[ROOT]['out']);
    const c = server();
    c.s.handle(runReq(doc, { seed: 7 }));
    const fc = await within(1000, c.finished());
    expect(fc.indicators[ROOT]['out']).not.toBe(fa.indicators[ROOT]['out']);
  });

  it('installs the run secrets (DB aliases, bridge tokens) before the run starts', async () => {
    const seen: RunSecrets[] = [];
    const { s, finished } = server({ applySecrets: (x) => seen.push(x) });
    s.handle(runReq(new ProgramBuilder().node('r', 'test.rnd').doc, { secrets: { db: { lab: 'sqlite:/tmp/x.db' }, bridgeTokens: { 'LVBRIDGE::pc::7000': 't' } } }));
    await within(1000, finished());
    expect(seen).toEqual([{ db: { lab: 'sqlite:/tmp/x.db' }, bridgeTokens: { 'LVBRIDGE::pc::7000': 't' } }]);
  });

  it('sends variants as plain { type, value, attrs } so attributes survive postMessage', async () => {
    const { s, events, finished } = server();
    s.handle(runReq(new ProgramBuilder().node('v', 'test.var').indicator('out', { k: 'variant' }).wire('v.v', 'out.value').doc));
    const f = await within(1000, finished());
    const plain = { type: { k: 'f64' }, value: 4, attrs: { unit: 'V' } };
    expect(structuredClone(f.indicators[ROOT]['out'])).toEqual(plain);
    const ind = events.find((e) => e.t === 'indicator');
    expect(structuredClone((ind as { value: unknown }).value)).toEqual(plain);
  });

  it('coalesces probed wire values per wire, latest wins', async () => {
    const posted: EngineEvent[] = [];
    let emitRef: ((e: import('./contracts').RunEvent) => void) | null = null;
    const s = createEngineServer((e) => posted.push(e), {
      registry: fakeRegistry([block]), flushMs: 10,
      createDebug: (_cfg, emit) => {
        emitRef = emit;
        return { highlightMs: 0, breakpoints: new Set(), probes: new Set(), beforeNode: async () => {}, pause() {}, resume() {}, step() {} };
      },
    });
    s.handle(runReq(new ProgramBuilder().node('b', 'test.block').doc, { debug: { highlightMs: 0, breakpoints: [], probes: ['x'] } }));
    for (let i = 0; i < 100; i++) emitRef!({ t: 'wire', program: ROOT, path: '', wireId: 'w1', value: i });
    emitRef!({ t: 'wire', program: ROOT, path: '', wireId: 'w2', value: 'b' });
    emitRef!({ t: 'node', program: ROOT, path: '', nodeId: 'b', phase: 'start' });
    await new Promise((r) => setTimeout(r, 40));
    const wires = posted.filter((e) => e.t === 'wire');
    expect(wires).toEqual([
      { runId: 'r1', t: 'wire', program: ROOT, path: '', wireId: 'w1', value: 99 },
      { runId: 'r1', t: 'wire', program: ROOT, path: '', wireId: 'w2', value: 'b' },
    ]);
    // highlightMs 0: node events are dropped (nothing draws them).
    expect(posted.filter((e) => e.t === 'node')).toEqual([]);
    s.handle({ t: 'abort', runId: 'r1' });
  });
});
