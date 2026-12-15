// The experimental NI-DAQmx pack through the real path (native host process, koffi, a loaded library) against a fake
// DAQmx library compiled here with the system compiler. Skipped, with the reason printed, when there is no compiler.
import { afterAll, describe, expect, it } from 'vitest';
import { nativeHost } from '../../engine/native/client';
import { realClock, NodeRegistry, parseConfig, type NodeContext, type NodeDef } from '../../engine/registry';
import { makeCtx } from '../../engine/nodes/test-helpers';
import { registerBundledPack } from '../../engine/packs';
import { bundledPacks } from '../../engine/packs/bundled';
import { HostFfi } from '../ffi';
import { buildFakeDaqmx } from '../../../packs/daq-nidaqmx/c-fake';

const built = buildFakeDaqmx();
const skip = typeof built === 'object' ? built.skip : '';
if (skip) console.warn(`[nidaqmx native tests skipped] ${skip}`);
const LIB = typeof built === 'string' ? built : '';

const reg = new NodeRegistry();
for (const b of bundledPacks()) registerBundledPack(b.manifest, b.definition, reg);

let seq = 0;
function runCtx(): { ctx: NodeContext; end(): void } {
  const ac = new AbortController();
  return { ctx: makeCtx({ signal: ac.signal, clock: realClock, runId: `daqmx-native-${++seq}` }), end: () => ac.abort(new DOMException('The run ended.', 'AbortError')) };
}
async function node(kind: string, inputs: Record<string, unknown>, ctx: NodeContext, config: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const def = reg.get(`daq-nidaqmx/${kind}`) as NodeDef<any>;
  const c = parseConfig(def, config);
  if (!c.ok) throw new Error(c.error);
  return def.evaluate(inputs, ctx, c.config);
}
async function newTask(ctx: NodeContext): Promise<string> {
  const o = await node('createTask', { name: 't' }, ctx, { library: LIB });
  expect(o.errOut).toEqual({ status: false, code: 0, source: '' });
  return o.session;
}

afterAll(async () => {
  await nativeHost().dispose();
});

describe.skipIf(!!skip)('NI-DAQmx pack through the native host (fake DAQmx library)', () => {
  it('runs an acquisition: pointer handle out, strings, doubles, in/out values and a 2D read', async () => {
    const { ctx, end } = runCtx();
    const s = await newTask(ctx);
    expect((await node('createAIVoltage', { session: s, channels: 'Dev1/ai0:1', min: -10, max: 10 }, ctx, { terminal: 'RSE' })).errOut.status).toBe(false);
    const t = await node('configureSampleClock', { session: s, rate: 3000, samples: 3 }, ctx, { mode: 'CONTINUOUS' });
    expect(t).toMatchObject({ errOut: { status: false }, rate: 1e6 / 333 });
    expect((await node('start', { session: s }, ctx)).errOut.status).toBe(false);
    const r = await node('readAnalog', { session: s, samples: 3 }, ctx);
    expect(r.errOut.status).toBe(false);
    expect(r.data).toEqual([[0, 1, 2], [1000, 1001, 1002]]);
    expect(r.waveforms[1].dt).toBe(333 / 1e6);
    expect((await node('stop', { session: s }, ctx)).errOut.status).toBe(false);
    expect((await node('clear', { session: s }, ctx)).errOut.status).toBe(false);
    expect((await node('start', { session: s }, ctx)).errOut.code).toBe(5804);
    end();
  });

  it('writes analog and digital arrays that the library receives intact', async () => {
    const { ctx, end } = runCtx();
    const ffi = new HostFfi();
    const ao = await newTask(ctx);
    await node('createAOVoltage', { session: ao, channels: 'Dev1/ao0:1' }, ctx);
    expect((await node('writeAnalog', { session: ao, data: [[1.5, 2.5], [-3, 4]] }, ctx)).written).toBe(2);
    const got = [];
    for (let i = 0; i < 4; i++) got.push((await ffi.call({ path: LIB }, 'double fake_daqmx_last_ao(int i)', [i])).ret);
    expect(got).toEqual([1.5, 2.5, -3, 4]);

    const dout = await newTask(ctx);
    await node('createDigitalLine', { session: dout, lines: 'Dev1/port0/line0:2' }, ctx, { direction: 'output' });
    expect((await node('writeDigital', { session: dout, data: [1, 0, 1] }, ctx)).written).toBe(1);
    const bits = [];
    for (let i = 0; i < 3; i++) bits.push((await ffi.call({ path: LIB }, 'int fake_daqmx_last_do(int i)', [i])).ret);
    expect(bits).toEqual([1, 0, 1]);

    const di = await newTask(ctx);
    await node('createDigitalLine', { session: di, lines: 'Dev1/port0/line0:1' }, ctx, { direction: 'input' });
    expect((await node('readDigital', { session: di, samples: 2 }, ctx)).data).toEqual([[0, 1], [1, 0]]);
    const ctr = await newTask(ctx);
    await node('createCounterEdgeCount', { session: ctr }, ctx);
    expect((await node('readCounter', { session: ctr }, ctx)).count).toBe(42);
    end();
  });

  it('reports DAQmx errors with the text from DAQmxGetExtendedErrorInfo', async () => {
    const { ctx, end } = runCtx();
    const s = await newTask(ctx);
    const bad = await node('createAIVoltage', { session: s, channels: 'Dev9/ai0' }, ctx);
    expect(bad.errOut).toEqual({ status: true, code: 5803,
      source: 'DAQmxCreateAIVoltageChan failed: DAQmx error -200220 (Device identifier is invalid. Device Identifier: Dev9 Status Code: -200220).' });
    const limits = await node('createAIVoltage', { session: s, channels: 'Dev1/ai0', min: 5, max: 5 }, ctx);
    expect(limits.errOut.source).toContain('Min must be below max');
    expect((await node('createTask', { name: 'dup' }, ctx, { library: LIB })).errOut).toMatchObject({ status: true, code: 5802 });
    await node('createAIVoltage', { session: s, channels: 'Dev1/ai0' }, ctx);
    expect((await node('readAnalog', { session: s, samples: 5000 }, ctx)).errOut.source).toContain('DAQmx error -200284');
    end();
  });

  it('lists devices through the size-query-then-fill convention', async () => {
    const { ctx, end } = runCtx();
    const r = await node('devices', {}, ctx, { library: LIB });
    expect(r).toMatchObject({ errOut: { status: false }, names: ['Dev1', 'cDAQ1Mod1'], products: ['USB-6009', 'NI 9201'] });
    end();
  });

  it('clears the tasks of a run when it ends', async () => {
    const { ctx, end } = runCtx();
    const ffi = new HostFfi();
    await newTask(ctx);
    const before = (await ffi.call({ path: LIB }, 'int fake_daqmx_live_tasks(void)', [])).ret as number;
    expect(before).toBeGreaterThan(0);
    end();
    await new Promise((r) => setTimeout(r, 200));
    expect((await ffi.call({ path: LIB }, 'int fake_daqmx_live_tasks(void)', [])).ret as number).toBeLessThan(before);
  });

  it('a library crash in a read fails that node, and the task then says it was lost', async () => {
    const { ctx, end } = runCtx();
    const s = await newTask(ctx);
    await node('createAIVoltage', { session: s, channels: 'Dev1/ai0' }, ctx);
    const r = await node('readAnalog', { session: s, samples: 666 }, ctx);
    expect(r.errOut).toEqual({ status: true, code: 5803,
      source: 'The NI-DAQmx library crashed in DAQmxReadAnalogF64. Any open device was closed; open it again.' });
    expect((await node('start', { session: s }, ctx)).errOut.code).toBe(5804);
    end();
  });

  it('abort during a blocked read settles in under 1 s', async () => {
    const { ctx, end } = runCtx();
    const s = await newTask(ctx);
    await node('createAIVoltage', { session: s, channels: 'Dev1/ai0' }, ctx);
    const t = Date.now();
    const p = node('readAnalog', { session: s, samples: 777 }, ctx);
    setTimeout(end, 100);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - t).toBeLessThan(1000);
  });
});
