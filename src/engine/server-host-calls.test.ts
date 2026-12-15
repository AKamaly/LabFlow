// I4 and I5: without a local printToPdf or camera, the engine asks its host (main or the renderer) with an
// event and waits for the matching result request.
import { describe, expect, it } from 'vitest';
import type { EngineEvent } from './protocol';
import type { NodeDef } from './registry';
import { createEngineServer } from './server';
import { ProgramBuilder, fakeRegistry, within } from './test-fixtures';

const ROOT = '/p/main.lfp';

const print: NodeDef = {
  kind: 'test.print', title: 'Print', category: 'Reports', aliases: [], glyph: 'P', effects: 'io', doc: 'Prints (test fake).',
  inputs: [], outputs: [{ id: 'ok', label: 'ok', type: { k: 'string' } }],
  evaluate: async (_i, ctx) => {
    try {
      await ctx.ui.printToPdf('<h1>R</h1>', '/tmp/r.pdf');
      return { ok: 'yes' };
    } catch (e) {
      return { ok: (e as Error).message };
    }
  },
};

const cam: NodeDef = {
  kind: 'test.cam', title: 'Cam', category: 'Signals', aliases: [], glyph: 'C', effects: 'io', doc: 'Lists cameras (test fake).',
  inputs: [], outputs: [{ id: 'n', label: 'n', type: { k: 'string' } }],
  evaluate: async (_i, ctx) => {
    const r = await ctx.ui.camera!({ op: 'list' });
    return { n: 'devices' in r ? r.devices.map((d) => d.label).join(',') : 'frame' };
  },
};

function setup() {
  const events: EngineEvent[] = [];
  const waiters: (() => void)[] = [];
  const s = createEngineServer((e) => {
    events.push(e);
    for (const w of waiters.splice(0)) w();
  }, { registry: fakeRegistry([print, cam]) });
  const until = <T extends EngineEvent['t']>(t: T): Promise<Extract<EngineEvent, { t: T }>> => new Promise((resolve) => {
    const check = () => {
      const hit = events.find((e) => e.t === t);
      if (hit) resolve(hit as Extract<EngineEvent, { t: T }>);
      else waiters.push(check);
    };
    check();
  });
  return { s, until };
}

function program(kind: string, port: string) {
  return new ProgramBuilder().node('x', kind).indicator('out', { k: 'string' }).wire(`x.${port}`, 'out.value').doc;
}

describe('engine host calls', () => {
  it('printToPdf posts printPdf and resolves on printPdfResult ok', async () => {
    const { s, until } = setup();
    s.handle({ t: 'run', runId: 'r1', root: ROOT, docs: { [ROOT]: program('test.print', 'ok') }, controls: {}, aliases: {} });
    const ask = await within(1000, until('printPdf'));
    expect(ask).toMatchObject({ runId: 'r1', html: '<h1>R</h1>', path: '/tmp/r.pdf' });
    s.handle({ t: 'printPdfResult', runId: 'r1', reqId: ask.reqId, ok: true });
    const f = await within(1000, until('finished'));
    expect(f.indicators[ROOT]).toEqual({ out: 'yes' });
  });

  it('a failed print rejects with the host message', async () => {
    const { s, until } = setup();
    s.handle({ t: 'run', runId: 'r1', root: ROOT, docs: { [ROOT]: program('test.print', 'ok') }, controls: {}, aliases: {} });
    const ask = await within(1000, until('printPdf'));
    s.handle({ t: 'printPdfResult', runId: 'r1', reqId: ask.reqId, ok: false, error: 'Disk full.' });
    expect((await within(1000, until('finished'))).indicators[ROOT]).toEqual({ out: 'Disk full.' });
  });

  it('camera posts a camera event and resolves on cameraResult', async () => {
    const { s, until } = setup();
    s.handle({ t: 'run', runId: 'r1', root: ROOT, docs: { [ROOT]: program('test.cam', 'n') }, controls: {}, aliases: {} });
    const ask = await within(1000, until('camera'));
    expect(ask.req).toEqual({ op: 'list' });
    s.handle({ t: 'cameraResult', runId: 'r1', reqId: ask.reqId, reply: { devices: [{ id: 'a', label: 'FaceTime' }] } });
    expect((await within(1000, until('finished'))).indicators[ROOT]).toEqual({ out: 'FaceTime' });
  });
});
