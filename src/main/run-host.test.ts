import { describe, expect, it } from 'vitest';
import type { EngineEvent, EngineRequest } from '../engine/contracts';
import { ProgramBuilder, fakeRegistry } from '../engine/test-fixtures';
import { DocStore } from '../shared/store/doc-store';
import type { ProgramDoc } from '../shared/model/types';
import { createRunHost } from './run-host';
import { docKey, makeDocResolver } from './run-docs';

const F = { k: 'f64' } as const;

function setup(doc: ProgramDoc, path: string | null = '/w/top.lfp', disk: Record<string, ProgramDoc> = {}) {
  const store = new DocStore();
  const docId = store.open(doc, path);
  const sent: EngineRequest[] = [];
  const listeners: ((e: EngineEvent) => void)[] = [];
  const printed: string[] = [];
  const engine = { request: (r: EngineRequest) => sent.push(r), on: (cb: (e: EngineEvent) => void) => (listeners.push(cb), () => {}) };
  const keyOf = (id: string) => docKey(id, store.pathOf(id));
  const host = createRunHost({
    store, registry: fakeRegistry(), keyOf,
    resolver: () => makeDocResolver(new Map([[keyOf(docId), store.get(docId)]]), (p) => disk[p]),
    project: () => ({ path: '/w/p.lfproj', doc: { format: 'labflow.project', version: 1, name: 'P', programs: [],
      instruments: [{ alias: 'dmm', resource: 'SIM::DMM' }] } }),
  }, engine, {
    printToPdf: async (html, p) => {
      if (p.includes('bad')) throw new Error('No room.');
      printed.push(`${p}:${html}`);
    },
    newRunId: () => 'r1',
  });
  const emit = (e: EngineEvent) => listeners.forEach((l) => l(e));
  return { store, docId, sent, host, emit, printed };
}

const adder = () => new ProgramBuilder('Adder').control('a', F, 2).control('b', F, 3).indicator('sum')
  .node('add', 'num.add').wire('a.value', 'add.a').wire('b.value', 'add.b').wire('add.result', 'sum.value').connector(['a', 'b'], ['sum']).doc;

describe('run host', () => {
  it('Run locks the doc, sends run with every reachable subprogram and the aliases, and unlocks on finished', () => {
    const top = new ProgramBuilder('Top').indicator('out').node('s1', 'sub', { path: 'lib/adder.lfp' }).wire('s1.out:sum', 'out.value').doc;
    const { store, docId, sent, host, emit } = setup(top, '/w/top.lfp', { '/w/lib/adder.lfp': adder() });
    const r = host.start(docId, { x: 1 });
    expect(r).toEqual({ ok: true, value: { runId: 'r1', root: '/w/top.lfp' } });
    expect(sent[0]).toMatchObject({ t: 'run', runId: 'r1', root: '/w/top.lfp', controls: { '/w/top.lfp': { x: 1 } }, aliases: { dmm: 'SIM::DMM' } });
    expect(Object.keys((sent[0] as Extract<EngineRequest, { t: 'run' }>).docs).sort()).toEqual(['/w/lib/adder.lfp', '/w/top.lfp']);
    expect(() => store.apply(docId, [{ op: 'setMeta', name: 'X' }], { label: 'x', source: 'user' })).toThrow('Stop the run to edit this program.');
    expect(host.running()).toEqual([docId]);
    expect(host.start(docId, {})).toEqual({ ok: false, error: 'This program is already running.' });
    emit({ t: 'finished', runId: 'r1', indicators: {}, result: { status: 'ok', durationMs: 1 } });
    expect(host.running()).toEqual([]);
    expect(() => store.apply(docId, [{ op: 'setMeta', name: 'X' }], { label: 'x', source: 'user' })).not.toThrow();
  });

  it('a broken program does not start and names its first error', () => {
    const doc = adder();
    doc.diagram.wires = doc.diagram.wires.filter((w) => w.to.port !== 'b');
    const { docId, sent, host } = setup(doc, null);
    const r = host.start(docId, {});
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/^The program has 1 error\. /);
    expect(sent).toEqual([]);
  });

  it('answers printPdf with printPdfResult, ok or with the error', async () => {
    const { sent, emit, printed } = setup(adder());
    emit({ t: 'printPdf', runId: 'r1', reqId: 'q1', html: '<p>R</p>', path: '/tmp/r.pdf' });
    emit({ t: 'printPdf', runId: 'r1', reqId: 'q2', html: '<p>R</p>', path: '/tmp/bad.pdf' });
    await new Promise((r) => setTimeout(r, 0));
    expect(printed).toEqual(['/tmp/r.pdf:<p>R</p>']);
    expect(sent).toContainEqual({ t: 'printPdfResult', runId: 'r1', reqId: 'q1', ok: true });
    expect(sent).toContainEqual({ t: 'printPdfResult', runId: 'r1', reqId: 'q2', ok: false, error: 'No room.' });
  });

  it('forwards only renderer engine requests', () => {
    const { sent, host } = setup(adder());
    expect(host.send({ t: 'abort', runId: 'r1' })).toEqual({ ok: true, value: undefined });
    expect(host.send({ t: 'run' } as never)).toMatchObject({ ok: false });
    expect(sent).toEqual([{ t: 'abort', runId: 'r1' }]);
  });
});

describe('run host, shell integration 2', () => {
  it('sends typedefs, secrets and the seed with the run, and reports every run it starts', () => {
    const doc = new ProgramBuilder('T').control('a', { k: 'ref', path: 'types/volt.lftype' } as never, 0).doc;
    const store = new DocStore();
    const docId = store.open(doc, '/w/t.lfp');
    const sent: EngineRequest[] = [];
    const started: unknown[] = [];
    const keyOf = (id: string) => docKey(id, store.pathOf(id));
    const td = { format: 'labflow.type', version: 1, name: 'volt', type: { k: 'f64' }, control: { kind: 'numeric', props: {} } };
    const host = createRunHost({
      store, registry: fakeRegistry(), keyOf, resolver: () => makeDocResolver(new Map([[keyOf(docId), store.get(docId)]])), project: () => null,
    }, { request: (r) => sent.push(r), on: () => () => {} }, {
      printToPdf: async () => {}, newRunId: () => 'r9',
      typeLoader: () => (p) => (p === '/w/types/volt.lftype' ? td as never : undefined),
      secrets: () => ({ db: { lab: 'sqlite:/x.db' } }),
      onRunStarted: (r) => started.push(r),
    });
    const r = host.start(docId, {}, { seed: 5 });
    expect(r.ok).toBe(true);
    expect(sent[0]).toMatchObject({ t: 'run', runId: 'r9', seed: 5, secrets: { db: { lab: 'sqlite:/x.db' } }, types: { '/w/types/volt.lftype': td } });
    expect(started).toEqual([{ runId: 'r9', docId, root: '/w/t.lfp' }]);
  });
});

describe('run host, merged lanes (globals, libraries)', () => {
  it('sends the shared values files the compile read and the project library versions', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { NodeRegistry } = await import('../engine/registry');
    const { registerAll } = await import('../engine/nodes/index');
    const { serializeGlobals } = await import('../shared/model/globals');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-rh-'));
    fs.writeFileSync(path.join(dir, 'shared.lfglobals'), serializeGlobals({ format: 'labflow.globals', version: 1, values: [{ name: 'limit', type: { k: 'f64' }, value: 3 }] }));
    const reg = new NodeRegistry();
    registerAll(reg);
    const doc = new ProgramBuilder('G').node('g', 'global.read', { file: 'shared.lfglobals', name: 'limit' }).indicator('out').wire('g.value', 'out.value').doc;
    const store = new DocStore();
    const docId = store.open(doc, path.join(dir, 'g.lfp'));
    const sent: EngineRequest[] = [];
    const keyOf = (id: string) => docKey(id, store.pathOf(id));
    const host = createRunHost({
      store, registry: reg, keyOf, resolver: () => makeDocResolver(new Map([[keyOf(docId), store.get(docId)]])),
      project: () => ({ path: path.join(dir, 'p.lfproj'), doc: { format: 'labflow.project', version: 1, name: 'P', programs: [], instruments: [],
        libraries: [{ path: 'libs/u.lfpack-lib', version: '2.0.0' }] } }),
    }, { request: (r) => sent.push(r), on: () => () => {} }, { printToPdf: async () => {}, newRunId: () => 'g1' });
    expect(host.start(docId, {})).toMatchObject({ ok: true });
    const req = sent[0] as Extract<EngineRequest, { t: 'run' }>;
    expect(req.globals?.[path.join(dir, 'shared.lfglobals')]?.values[0].value).toBe(3);
    expect(req.libraries).toEqual({ [path.join(dir, 'libs/u.lfpack-lib')]: '2.0.0' });
  });
});

describe('run host, panel close', () => {
  it('lists the runs whose event structure handles the panel close until they finish', () => {
    const { docId, host, emit } = setup(adder());
    expect(host.start(docId, {})).toMatchObject({ ok: true });
    expect(host.panelCloseRuns()).toEqual([]);
    emit({ t: 'started', runId: 'r1', registered: [{ itemId: 'panel', type: 'panelClose' } as never] });
    expect(host.panelCloseRuns()).toEqual([{ runId: 'r1', root: '/w/top.lfp' }]);
    emit({ t: 'finished', runId: 'r1', result: { status: 'ok', durationMs: 1 }, indicators: {} });
    expect(host.panelCloseRuns()).toEqual([]);
  });
});

describe('run host, close and quit', () => {
  it('stopRuns aborts the runs of a doc and resolves when they finish', async () => {
    const { docId, host, emit, sent, store } = setup(adder());
    expect(host.start(docId, {})).toMatchObject({ ok: true });
    expect(host.runsOf(docId)).toEqual(['r1']);
    let done = false;
    const p = host.stopRuns(host.runsOf(docId), 1000).then(() => { done = true; });
    expect(sent.at(-1)).toEqual({ t: 'abort', runId: 'r1' });
    await new Promise((r) => setTimeout(r, 5));
    expect(done).toBe(false);
    emit({ t: 'finished', runId: 'r1', result: { status: 'aborted', durationMs: 1 }, indicators: {} });
    await p;
    expect(host.runsOf(docId)).toEqual([]);
    expect(() => store.apply(docId, [{ op: 'setMeta', name: 'X' }], { label: 'x', source: 'user' })).not.toThrow();
  });

  it('a run that ignores Abort is forced after the bound: the engine is killed', async () => {
    const store = new DocStore();
    const docId = store.open(adder(), '/w/top.lfp');
    const keyOf = (id: string) => docKey(id, store.pathOf(id));
    const kills: number[] = [];
    const host = createRunHost({ store, registry: fakeRegistry(), keyOf,
      resolver: () => makeDocResolver(new Map([[keyOf(docId), store.get(docId)]])), project: () => null },
    { request: () => {}, on: () => () => {}, kill: () => { kills.push(1); } }, { printToPdf: async () => {}, newRunId: () => 'r1' });
    host.start(docId, {});
    await host.stopRuns(['r1'], 20);
    expect(kills).toEqual([1]);
    expect(host.running()).toEqual([]);
  });
});

describe('run host, renderer requests', () => {
  it('refuses raw io and discover from the renderer', () => {
    const { sent, host } = setup(adder());
    expect(host.send({ t: 'io', reqId: 'q', resource: 'TCPIP::10.0.0.5::INSTR', command: 'OUTP ON', read: false, timeoutMs: 100 } as never))
      .toEqual({ ok: false, error: 'That engine request is not allowed.' });
    expect(host.send({ t: 'discover', reqId: 'q' } as never)).toMatchObject({ ok: false });
    expect(sent).toEqual([]);
  });
});

describe('run host, Save Image paths', () => {
  it('only a path the engine asked for may be written, once, and not after the run ends', () => {
    const { host, emit } = setup(adder());
    expect(host.takeImagePath('/Users/x/.zshrc')).toBe(false);
    emit({ t: 'panelAction', runId: 'r1', reqId: 'q1', program: '/w/top.lfp', callPath: '', itemId: 'g', action: 'exportImage', path: '/w/plot.png' });
    expect(host.takeImagePath('/w/plot.png')).toBe(true);
    expect(host.takeImagePath('/w/plot.png')).toBe(false);
    emit({ t: 'panelAction', runId: 'r1', reqId: 'q2', program: '/w/top.lfp', callPath: '', itemId: 'g', action: 'exportImage', path: '/w/b.png' });
    emit({ t: 'finished', runId: 'r1', result: { status: 'ok', durationMs: 1 }, indicators: {} });
    expect(host.takeImagePath('/w/b.png')).toBe(false);
  });
});
