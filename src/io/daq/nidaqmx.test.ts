// The experimental NI-DAQmx pack against a fake binding (plain JS). No driver, no hardware.
import { afterEach, describe, expect, it } from 'vitest';
import { realClock, NodeRegistry, parseConfig, type NodeContext, type NodeDef } from '../../engine/registry';
import { makeCtx } from '../../engine/nodes/test-helpers';
import { sessionsOf } from '../../engine/nodes/session-log';
import { registerBundledPack } from '../../engine/packs';
import { bundledPacks } from '../../engine/packs/bundled';
import { BUNDLED_MANIFESTS } from '../../engine/packs/bundled-manifests';
import { useFfi } from '../ffi';
import { FakeDaqmxBinding, countChannels } from '../../../packs/daq-nidaqmx/fake-binding';
import { channelMajor, channelText } from '../../../packs/daq-nidaqmx/entry';
import { DAQMX_LIBRARY, MACOS_MESSAGE, locateDaqmx, split } from '../../../packs/daq-nidaqmx/daqmx';
import { daqmxTasks } from '../../../packs/daq-nidaqmx/daqmx';

const KINDS = ['devices', 'createTask', 'createAIVoltage', 'createAOVoltage', 'createDigitalLine', 'createCounterEdgeCount', 'configureSampleClock',
  'start', 'stop', 'waitUntilDone', 'readAnalog', 'writeAnalog', 'readDigital', 'writeDigital', 'readCounter', 'clear'];
const LIB = '/fake/nicaiu.dll';

let registry: NodeRegistry | undefined;
function reg(): NodeRegistry {
  if (!registry) {
    registry = new NodeRegistry();
    for (const b of bundledPacks()) registerBundledPack(b.manifest, b.definition, registry);
  }
  return registry;
}

let runSeq = 0;
function runCtx(): { ctx: NodeContext; end(): void } {
  const ac = new AbortController();
  return { ctx: makeCtx({ signal: ac.signal, clock: realClock, runId: `daqmx-test-${++runSeq}` }), end: () => ac.abort(new DOMException('The run ended.', 'AbortError')) };
}

async function node(kind: string, inputs: Record<string, unknown>, ctx: NodeContext, config: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const def = reg().get(`daq-nidaqmx/${kind}`) as NodeDef<any>;
  if (!def) throw new Error(`no ${kind}`);
  const c = parseConfig(def, config);
  if (!c.ok) throw new Error(c.error);
  return def.evaluate(inputs, ctx, c.config);
}

let fake: FakeDaqmxBinding;
function withFake(): FakeDaqmxBinding {
  fake = new FakeDaqmxBinding();
  useFfi({ binding: () => fake, exists: (p) => p === LIB });
  return fake;
}
afterEach(() => useFfi(null));

async function newTask(ctx: NodeContext, name = ''): Promise<string> {
  const o = await node('createTask', { name }, ctx, { library: LIB });
  expect(o.errOut.status).toBe(false);
  return o.session;
}

describe('NI-DAQmx pack (experimental)', () => {
  it('is a bundled pack marked experimental and untested on hardware, with all its nodes', () => {
    const m = BUNDLED_MANIFESTS.find((b) => b.manifest.id === 'daq-nidaqmx')!.manifest;
    expect(m.name).toContain('experimental');
    expect(m.description).toContain('Experimental');
    expect(m.description).toContain('not tested on real hardware');
    expect(m.description).toContain('macOS');
    expect(m.permissions).toEqual(['instruments', 'native']);
    for (const k of KINDS) {
      const def = reg().get(`daq-nidaqmx/${k}`);
      expect(def, k).toBeDefined();
      expect(def!.effects).toBe('instrument');
      expect(def!.doc).not.toContain(String.fromCharCode(0x2014));
    }
    expect(reg().list().filter((d) => reg().packOf(d.kind) === 'daq-nidaqmx')).toHaveLength(KINDS.length);
  });

  it('says DAQmx does not exist on macOS, and finds the driver by platform paths', () => {
    expect(() => locateDaqmx(undefined, 'darwin')).toThrow(MACOS_MESSAGE);
    expect(DAQMX_LIBRARY.candidates.win32![0]).toMatch(/nicaiu\.dll$/);
    expect(DAQMX_LIBRARY.candidates.linux![0]).toMatch(/libnidaqmx\.so$/);
    expect(() => locateDaqmx(undefined, 'win32')).toThrow('NI-DAQmx is not installed. Install it from NI');
    expect(() => locateDaqmx('/no/such/file', 'darwin')).toThrow('library file /no/such/file was not found');
  });

  it('createTask fails with 5801 and the macOS text when no driver can be found', async () => {
    useFfi({ binding: () => new FakeDaqmxBinding(), exists: () => false });
    const { ctx, end } = runCtx();
    const r = await node('createTask', {}, ctx);
    expect(r.errOut.code).toBe(5801);
    expect(r.errOut.source).toMatch(process.platform === 'darwin' ? /not available on macOS/ : /not installed/);
    end();
  });

  it('runs a finite analog acquisition: task, channels, timing, start, read, stop, clear', async () => {
    const f = withFake();
    const { ctx, end } = runCtx();
    const s = await newTask(ctx, 'bench');
    expect(sessionsOf(ctx.runId)[0]).toMatchObject({ resource: 'NI-DAQmx task bench', simulated: false });
    const ai = await node('createAIVoltage', { session: s, channels: 'Dev1/ai0:2, Dev1/ai5', min: -5, max: 5 }, ctx, { terminal: 'DIFF' });
    expect(ai.errOut.status).toBe(false);
    const create = f.calls.find((c) => c.fn === 'DAQmxCreateAIVoltageChan')!;
    expect(create.args.slice(1)).toEqual(['Dev1/ai0:2, Dev1/ai5', '', 10106, -5, 5, 10348, null]);
    const t = await node('configureSampleClock', { session: s, rate: 3000, samples: 4 }, ctx, { mode: 'FINITE' });
    expect(t).toMatchObject({ errOut: { status: false }, rate: 1e6 / 333 });
    expect(f.calls.find((c) => c.fn === 'DAQmxCfgSampClkTiming')!.args.slice(1)).toEqual(['', 3000, 10280, 10178, 4]);
    expect((await node('start', { session: s }, ctx)).errOut.status).toBe(false);
    const r = await node('readAnalog', { session: s, samples: 3, timeout: 2 }, ctx);
    expect(r.errOut.status).toBe(false);
    expect(r.data).toEqual([[0, 1, 2], [1000, 1001, 1002], [2000, 2001, 2002], [3000, 3001, 3002]]);
    expect(r.waveforms).toHaveLength(4);
    expect(r.waveforms[2]).toMatchObject({ dt: 333 / 1e6, y: [2000, 2001, 2002] });
    expect(r.first).toBe(0);
    const read = f.calls.find((c) => c.fn === 'DAQmxReadAnalogF64')!;
    expect(read.args.slice(1, 4)).toEqual([3, 2, 0]);   // 3 samples, 2 s timeout, GroupByChannel
    expect(read.args[5]).toBe(12);                      // array size in samples: 4 channels x 3
    expect((await node('waitUntilDone', { session: s, timeout: -1 }, ctx)).errOut.status).toBe(false);
    expect((await node('stop', { session: s }, ctx)).errOut.status).toBe(false);
    expect((await node('clear', { session: s }, ctx)).errOut.status).toBe(false);
    expect([...f.tasks.values()].every((x) => x.cleared)).toBe(true);
    expect((await node('readAnalog', { session: s }, ctx)).errOut).toMatchObject({ status: true, code: 5804 });
    end();
  });

  it('reads one on-demand sample with dt of 1 s when the task has no sample clock', async () => {
    withFake();
    const { ctx, end } = runCtx();
    const s = await newTask(ctx);
    await node('createAIVoltage', { session: s, channels: ['Dev1/ai0'] }, ctx);
    const r = await node('readAnalog', { session: s }, ctx);
    expect(r.data).toEqual([[0]]);
    expect(r.waveforms[0].dt).toBe(1);
    end();
  });

  it('writes analog data: a number, a flat list and one list per channel', async () => {
    const f = withFake();
    const { ctx, end } = runCtx();
    const s = await newTask(ctx);
    await node('createAOVoltage', { session: s, channels: 'Dev1/ao0:1' }, ctx);
    expect((await node('writeAnalog', { session: s, data: 2.5 }, ctx)).written).toBe(1);
    expect(f.analogWritten).toEqual([2.5, 2.5]);
    expect((await node('writeAnalog', { session: s, data: [1, 2, 3, 4] }, ctx)).written).toBe(2);
    expect(f.analogWritten).toEqual([1, 2, 3, 4]);
    expect((await node('writeAnalog', { session: s, data: [[1, 2], [3, 4]] }, ctx, { autoStart: false })).written).toBe(2);
    const w = f.calls.filter((c) => c.fn === 'DAQmxWriteAnalogF64').at(-1)!;
    expect(w.args.slice(1, 5)).toEqual([2, 0, 10, 0]);   // autoStart off, 10 s timeout, GroupByChannel
    const odd = await node('writeAnalog', { session: s, data: [1, 2, 3] }, ctx);
    expect(odd.errOut).toEqual({ status: true, code: 5806, source: '3 values do not split evenly over 2 channels.' });
    const wrong = await node('writeAnalog', { session: s, data: [[1, 2]] }, ctx);
    expect(wrong.errOut.source).toBe('The task has 2 channels, but data has 1 lists.');
    end();
  });

  it('reads and writes digital lines, per line and as one channel of several lines', async () => {
    const f = withFake();
    const { ctx, end } = runCtx();
    const di = await newTask(ctx);
    await node('createDigitalLine', { session: di, lines: 'Dev1/port0/line0:2' }, ctx, { direction: 'input' });
    expect(f.calls.find((c) => c.fn === 'DAQmxCreateDIChan')!.args.slice(1)).toEqual(['Dev1/port0/line0:2', '', 0]);
    const r = await node('readDigital', { session: di, samples: 2 }, ctx);
    expect(r.data).toEqual([[0, 1], [1, 0], [0, 1]]);
    expect(r.first).toBe(0);

    const dout = await newTask(ctx);
    await node('createDigitalLine', { session: dout, lines: 'Dev1/port1/line0:3' }, ctx, { direction: 'output', grouping: 'ALL_LINES' });
    expect(f.calls.find((c) => c.fn === 'DAQmxCreateDOChan')!.args[3]).toBe(1);
    expect((await node('writeDigital', { session: dout, data: [1, 0, 5, 0] }, ctx)).written).toBe(1);
    expect(f.digitalWritten).toEqual([1, 0, 1, 0]);
    const short = await node('writeDigital', { session: dout, data: [1, 0, 1] }, ctx);
    expect(short.errOut.source).toBe('Each channel takes 4 lines per sample, but 3 values were given for it.');
    end();
  });

  it('counts edges: creates the channel with the enums and reads the count', async () => {
    const f = withFake();
    const { ctx, end } = runCtx();
    const s = await newTask(ctx);
    await node('createCounterEdgeCount', { session: s, counter: 'Dev1/ctr0' }, ctx, { edge: 'FALLING', direction: 'DOWN', initial: 7 });
    expect(f.calls.find((c) => c.fn === 'DAQmxCreateCICountEdgesChan')!.args.slice(1)).toEqual(['Dev1/ctr0', '', 10171, 7, 10124]);
    expect((await node('readCounter', { session: s }, ctx)).count).toBe(42);
    end();
  });

  it('turns DAQmx error codes into readable errors using DAQmxGetExtendedErrorInfo', async () => {
    withFake();
    const { ctx, end } = runCtx();
    const s = await newTask(ctx);
    const bad = await node('createAIVoltage', { session: s, channels: 'Dev9/ai0' }, ctx);
    expect(bad.errOut).toEqual({ status: true, code: 5803,
      source: 'DAQmxCreateAIVoltageChan failed: DAQmx error -200220 (Device identifier is invalid. Device Identifier: Dev9 Status Code: -200220).' });
    const dup = await node('createTask', { name: 'dup' }, ctx, { library: LIB });
    expect(dup.errOut.code).toBe(5802);
    expect(dup.errOut.source).toContain('DAQmx error -200089');
    expect(dup.session).toBe('');
    await node('createAIVoltage', { session: s, channels: 'Dev1/ai0' }, ctx);
    const late = await node('readAnalog', { session: s, samples: 5000 }, ctx);
    expect(late.errOut.source).toContain('DAQmx error -200284');
    expect(late.data).toEqual([]);
    end();
  });

  it('rejects bad input before it reaches the driver', async () => {
    withFake();
    const { ctx, end } = runCtx();
    const s = await newTask(ctx);
    await node('createAIVoltage', { session: s }, ctx);
    expect((await node('readAnalog', { session: s, samples: 0 }, ctx)).errOut).toEqual({ status: true, code: 5806, source: 'samples per channel must be a whole number above 0.' });
    expect((await node('readAnalog', { session: s, timeout: -5 }, ctx)).errOut.code).toBe(5806);
    expect((await node('configureSampleClock', { session: s, rate: 0 }, ctx)).errOut.source).toBe('rate must be above 0.');
    expect((await node('createAOVoltage', { session: s, channels: 7 }, ctx)).errOut.code).toBe(5806);
    expect((await node('readAnalog', { session: 'daq-labjack:1' }, ctx)).errOut.source).toBe('Session daq-labjack:1 is not an NI-DAQmx task session.');
    expect((await node('readAnalog', { session: '' }, ctx)).errOut.code).toBe(5804);
    end();
  });

  it('passes an incoming error through, except Clear Task, which still releases the task', async () => {
    const f = withFake();
    const { ctx, end } = runCtx();
    const s = await newTask(ctx);
    const incoming = { status: true, code: 1, source: 'earlier' };
    expect((await node('start', { session: s, errIn: incoming }, ctx)).errOut).toEqual(incoming);
    expect(f.calls.some((c) => c.fn === 'DAQmxStartTask')).toBe(false);
    expect((await node('clear', { session: s, errorIn: incoming }, ctx)).errOut).toEqual(incoming);
    expect([...f.tasks.values()][0].cleared).toBe(true);
    const def = reg().get('daq-nidaqmx/clear')!;
    expect(def.inputs).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'errorIn' })]));
    end();
  });

  it('clears every task a run created when the run ends, and says so after a host restart', async () => {
    const f = withFake();
    const { ctx, end } = runCtx();
    const a = await newTask(ctx);
    await newTask(ctx);
    expect(daqmxTasks.open().length).toBeGreaterThanOrEqual(2);
    end();
    await new Promise((r) => setTimeout(r, 20));
    expect([...f.tasks.values()].every((x) => x.cleared)).toBe(true);
    expect(daqmxTasks.open()).not.toContain(a);

    const { ctx: c2, end: end2 } = runCtx();
    const s = await newTask(c2);
    f.gen = 2;
    const lost = await node('start', { session: s }, c2);
    expect(lost.errOut.code).toBe(5804);
    expect(lost.errOut.source).toContain('native library host restarted');
    end2();
  });

  it('lists devices with product types, and nothing when there are none', async () => {
    const f = withFake();
    const { ctx, end } = runCtx();
    const r = await node('devices', {}, ctx, { library: LIB });
    expect(r).toMatchObject({ errOut: { status: false }, names: ['Dev1', 'cDAQ1Mod1'], products: ['USB-6009', 'NI 9201'] });
    const sizeCall = f.calls.find((c) => c.fn === 'DAQmxGetSysDevNames')!;
    expect(sizeCall.args).toEqual([null, 0]);
    f.devices = [];
    expect(await node('devices', {}, ctx, { library: LIB })).toMatchObject({ names: [], products: [] });
    end();
  });

  it('helpers: channel text, channel-major data, channel counting, splitting', () => {
    expect(channelText(' Dev1/ai0:3 ,Dev1/ai7;\n')).toBe('Dev1/ai0:3, Dev1/ai7');
    expect(channelText(['a', 'b'])).toBe('a, b');
    expect(() => channelText('  ')).toThrow('Name at least one channel.');
    expect(countChannels('Dev1/ai0:3, Dev1/ai7')).toBe(5);
    expect(channelMajor(true, 2)).toEqual({ flat: [1, 1], per: 1 });
    expect(channelMajor([[1, 2, 3], [4, 5, 6]], 2)).toEqual({ flat: [1, 2, 3, 4, 5, 6], per: 3 });
    expect(() => channelMajor([[1, 2], [3]], 2)).toThrow('same number of samples');
    expect(() => channelMajor([1, NaN], 2)).toThrow('Give data as');
    expect(split([1, 2, 3, 4], 2)).toEqual([[1, 2], [3, 4]]);
  });
});
