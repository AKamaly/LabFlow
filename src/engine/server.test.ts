import { describe, expect, it } from 'vitest';
import { createEngineServer } from './server';
import type { EngineEvent, EngineRequest } from './protocol';
import { parseProgram, serializeProgram } from '../shared/model/schema';
import type { ProgramDoc } from '../shared/model/types';
import type { NodeDef, SessionPoolLike } from './registry';
import { BOOL, F64, I32, ProgramBuilder, fakeRegistry, within } from './test-fixtures';

const ROOT = '/p/main.lfp';

const ask: NodeDef = {
  kind: 'test.ask', title: 'Ask', category: 'Dialogs', aliases: [], glyph: '?', effects: 'ui', doc: 'Asks (test fake).',
  inputs: [], outputs: [{ id: 'yes', label: 'yes', type: BOOL }],
  evaluate: async (_i, ctx) => ({ yes: (await ctx.ui.dialog('confirm', 'Go on?', { yes: 'Go' })) === true }),
};

function server(deps: Parameters<typeof createEngineServer>[1] = {}) {
  const events: EngineEvent[] = [];
  const waiters: (() => void)[] = [];
  const s = createEngineServer((e) => {
    events.push(e);
    for (const w of waiters.splice(0)) w();
  }, { registry: fakeRegistry([ask]), ...deps });
  const until = (pred: (e: EngineEvent) => boolean): Promise<EngineEvent> =>
    new Promise((resolve) => {
      const check = () => {
        const hit = events.find(pred);
        if (hit) resolve(hit);
        else waiters.push(check);
      };
      check();
    });
  const finished = (runId = 'r1') =>
    until((e) => e.t === 'finished' && e.runId === runId) as Promise<Extract<EngineEvent, { t: 'finished' }>>;
  return { s, events, until, finished };
}

function runReq(doc: ProgramDoc, controls: Record<string, unknown> = {}, extra: Partial<Extract<EngineRequest, { t: 'run' }>> = {}):
  EngineRequest {
  return { t: 'run', runId: 'r1', root: ROOT, docs: { [ROOT]: doc }, controls: { [ROOT]: controls }, aliases: {}, ...extra };
}

const indicatorEvents = (events: EngineEvent[], itemId: string) =>
  events.flatMap((e) => (e.t === 'indicator' && e.itemId === itemId ? [e.value] : []));

describe('engine server', () => {
  it('runs a program from JSON and posts finished with indicator values', async () => {
    const built = new ProgramBuilder().control('a').control('b').node('add', 'num.add').indicator('sum')
      .wire('a.value', 'add.a').wire('b.value', 'add.b').wire('add.result', 'sum.value').doc;
    const parsed = parseProgram(serializeProgram(built));
    if (!parsed.ok) throw new Error(parsed.error);
    const { s, events, finished } = server();
    s.handle(runReq(parsed.doc, { a: 2, b: 3 }));
    const f = await within(1000, finished());
    expect(events[0]).toEqual({ t: 'started', runId: 'r1' });
    expect(f.result.status).toBe('ok');
    expect(f.indicators).toEqual({ [ROOT]: { sum: 5 } });
    expect(events).toContainEqual({ runId: 'r1', t: 'indicator', program: ROOT, callPath: '', itemId: 'sum', value: 5 });
  });

  it('a broken program posts finished with the first compile error', async () => {
    const doc = new ProgramBuilder().node('n', 'nope.kind').doc;
    const { s, finished } = server();
    s.handle(runReq(doc));
    const f = await within(1000, finished());
    expect(f.result).toMatchObject({ status: 'error', error: { program: ROOT, nodeId: 'n' } });
  });

  it('coalesces 1,000 writes to one indicator in 10 ms to at most 2 events, the last value last', async () => {
    const doc = new ProgramBuilder().const('n', I32, 1000).indicator('i', I32)
      .struct('L', 'loop.for', {}, [(f) => f.node('i', 'terminal', { item: 'i' }).wire('@in.i', 'i.value')])
      .wire('n.value', 'L.count').doc;
    const { s, events, finished } = server();
    const t0 = performance.now();
    s.handle(runReq(doc));
    await within(1000, finished());
    expect(performance.now() - t0).toBeLessThan(200);
    const vals = indicatorEvents(events, 'i');
    expect(vals.length).toBeGreaterThan(0);
    expect(vals.length).toBeLessThanOrEqual(2);
    expect(vals[vals.length - 1]).toBe(999);
  });

  it('chart appends keep every point in order', async () => {
    const doc = new ProgramBuilder().const('n', I32, 3000).indicator('c', F64, { kind: 'chart' })
      .struct('L', 'loop.for', {}, [(f) => f.node('c', 'terminal', { item: 'c' }).wire('@in.i', 'c.value')])
      .wire('n.value', 'L.count').doc;
    const { s, events, finished } = server({ flushMs: 1 });
    s.handle(runReq(doc));
    await within(2000, finished());
    const batches = indicatorEvents(events, 'c') as { append: unknown[] }[];
    expect(batches.every((b) => Array.isArray(b.append))).toBe(true);
    expect(batches.flatMap((b) => b.append)).toEqual(Array.from({ length: 3000 }, (_, i) => i));
  });

  it('abort request ends the run as aborted', async () => {
    const doc = new ProgramBuilder().const('ms', F64, 10_000).node('w', 'time.wait').wire('ms.value', 'w.ms').doc;
    const { s, until, finished } = server();
    s.handle(runReq(doc));
    await until((e) => e.t === 'started');
    s.handle({ t: 'abort', runId: 'r1' });
    const f = await within(1000, finished());
    expect(f.result.status).toBe('aborted');
  });

  it('a dialog round-trips through dialog and dialogResult', async () => {
    const doc = new ProgramBuilder().node('q', 'test.ask').indicator('ok', BOOL).wire('q.yes', 'ok.value').doc;
    const { s, until, finished } = server();
    s.handle(runReq(doc));
    const d = (await within(1000, until((e) => e.t === 'dialog'))) as Extract<EngineEvent, { t: 'dialog' }>;
    expect(d).toMatchObject({ runId: 'r1', kind: 'confirm', text: 'Go on?', options: { yes: 'Go' } });
    s.handle({ t: 'dialogResult', runId: 'r1', reqId: d.reqId, value: true });
    expect((await within(1000, finished())).indicators).toEqual({ [ROOT]: { ok: true } });
  });

  it('setControl reaches a running loop, and a latch button resets after one read', async () => {
    const doc = new ProgramBuilder().indicator('n', I32)
      .struct('W', 'loop.while', { tunnels: [{ id: 'o', dir: 'out', mode: 'last' }] }, [
        (f) => f.const('ms', F64, 5).node('w', 'time.wait').node('stop', 'terminal', { item: 'stop' })
          .wire('ms.value', 'w.ms').wire('@in.i', 'w.pass').wire('w.pass', '@out.tun:o').wire('stop.value', '@out.stop'),
      ])
      .wire('W.tun:o', 'n.value').doc;
    doc.panel.items.push({ id: 'stop', kind: 'button', role: 'control', label: 'Stop', showLabel: true, x: 0, y: 0, w: 64, h: 24,
      type: BOOL, value: false, props: { mechanical: 'latch' } });
    const { s, events, finished } = server();
    s.handle(runReq(doc));
    await new Promise((r) => setTimeout(r, 30));
    s.handle({ t: 'setControl', runId: 'r1', program: ROOT, callPath: '', itemId: 'stop', value: true });
    const f = await within(1000, finished());
    expect(f.result.status).toBe('ok');
    expect(f.indicators[ROOT]['n']).toBeGreaterThan(0);
    expect(indicatorEvents(events, 'stop')).toEqual([false]);
  });

  it('io and discover requests answer with their own events', async () => {
    const calls: string[] = [];
    const sessions: SessionPoolLike = {
      open: async (r) => {
        calls.push(`open ${r}`);
        return 's1';
      },
      query: async (_id, cmd) => `reply to ${cmd}`,
      write: async (_id, cmd) => {
        calls.push(`write ${cmd}`);
      },
      read: async () => '',
      close: async () => {
        calls.push('close');
      },
      closeAll: async () => {},
      clear: async () => {},
      discover: async () => [],
      info: () => ({ resource: 'SIM::DMM', simulated: true }),
    };
    const { s, until } = server({ sessions: () => sessions });
    s.handle({ t: 'io', reqId: 'q1', resource: 'SIM::DMM', command: '*IDN?', read: true, timeoutMs: 500 });
    expect(await within(1000, until((e) => e.t === 'ioResult'))).toEqual({ t: 'ioResult', reqId: 'q1', ok: true, data: 'reply to *IDN?' });
    expect(calls).toEqual(['open SIM::DMM', 'close']);
    s.handle({ t: 'discover', reqId: 'd1' });
    const d = (await within(1000, until((e) => e.t === 'discoverResult'))) as Extract<EngineEvent, { t: 'discoverResult' }>;
    expect(d.resources.map((r) => r.resource)).toEqual(['SIM::DMM', 'SIM::PSU', 'SIM::SCOPE']);
  });
});
