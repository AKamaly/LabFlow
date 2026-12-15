// Test-only: an FfiBinding that answers the DAQmx calls the driver makes, in plain JS. It follows the documented
// behaviour of the C API (negative return codes, extended error text, channel-major data, size query for the
// device list). The error texts are the fake's own wording, not NI's.
import { protoName, type FfiArg, type FfiBinding, type FfiCallResult, type FfiLibSpec, type FfiMemType } from '../../src/io/ffi';

type Mem = { $mem: FfiMemType; n: number; init?: unknown[] | string };
const init = (a: FfiArg): number[] => ((a as Mem).init as number[] | undefined) ?? [];
const outs = (n: number, at: Record<number, unknown>): unknown[] => Array.from({ length: n }, (_, i) => (i in at ? at[i] : null));

/** How many channels a DAQmx channel string names: "Dev1/ai0:3, Dev1/ai7" is 5. */
export function countChannels(text: string): number {
  return text.split(',').map((s) => s.trim()).filter(Boolean).reduce((n, p) => {
    const m = /(\d+):(\d+)$/.exec(p);
    return n + (m ? Math.abs(Number(m[2]) - Number(m[1])) + 1 : 1);
  }, 0);
}

interface FakeTask { name: string; chans: number; lines: number; rate?: number; started: boolean; cleared: boolean; kinds: string[] }

export class FakeDaqmxBinding implements FfiBinding {
  calls: { fn: string; args: FfiArg[]; lib: FfiLibSpec }[] = [];
  tasks = new Map<number, FakeTask>();
  gen = 1;
  /** Last value written to analog and digital outputs, channel-major, as the driver sent it. */
  analogWritten: number[] = [];
  digitalWritten: number[] = [];
  devices = ['Dev1', 'cDAQ1Mod1'];
  products: Record<string, string> = { Dev1: 'USB-6009', cDAQ1Mod1: 'NI 9201' };
  private lastError = '';
  private seq = 1;

  generation(): number | undefined {
    return this.gen;
  }

  async readKept(): Promise<unknown[]> {
    throw new Error('DAQmx keeps no memory');
  }

  async freeKept(): Promise<void> {}

  private fail(code: number, text: string, n: number, at: Record<number, unknown> = {}): FfiCallResult {
    this.lastError = text;
    return { ret: code, outs: outs(n, at) };
  }

  private task(h: unknown): FakeTask | undefined {
    const t = this.tasks.get(Number(h));
    return t && !t.cleared ? t : undefined;
  }

  async call(lib: FfiLibSpec, proto: string, args: FfiArg[]): Promise<FfiCallResult> {
    const fn = protoName(proto);
    this.calls.push({ fn, args, lib });
    const t = this.task(args[0]);
    const needTask = (n: number): FfiCallResult | undefined => (t ? undefined : this.fail(-200088, 'Task is invalid (fake).', n));
    switch (fn) {
      case 'DAQmxCreateTask': {
        if (args[0] === 'dup') return this.fail(-200089, 'The task name is already in use (fake).', 2);
        const h = 4096 * ++this.seq;
        this.tasks.set(h, { name: String(args[0]), chans: 0, lines: 1, started: false, cleared: false, kinds: [] });
        return { ret: 0, outs: outs(2, { 1: [h] }) };
      }
      case 'DAQmxCreateAIVoltageChan': case 'DAQmxCreateAOVoltageChan': case 'DAQmxCreateDIChan': case 'DAQmxCreateDOChan': case 'DAQmxCreateCICountEdgesChan': {
        const e = needTask(8);
        if (e) return e;
        const text = String(args[1]);
        const bad = /Dev9/.test(text);
        if (bad) return this.fail(-200220, 'Device identifier is invalid.\nDevice Identifier: Dev9\n\nStatus Code: -200220', 8);
        const grouping = fn.includes('DIChan') || fn.includes('DOChan') ? Number(args[3]) : 0;
        const n = countChannels(text);
        t!.chans += grouping === 1 ? 1 : n;
        if (grouping === 1) t!.lines = n;
        t!.kinds.push(fn);
        return { ret: 0, outs: outs(8, {}) };
      }
      case 'DAQmxCfgSampClkTiming': {
        const e = needTask(6);
        if (e) return e;
        t!.rate = 1e6 / Math.round(1e6 / Number(args[2]));
        return { ret: 0, outs: outs(6, {}) };
      }
      case 'DAQmxGetSampClkRate': {
        const e = needTask(2);
        if (e) return e;
        if (t!.rate === undefined) return this.fail(-200452, 'The task has no sample clock (fake).', 2);
        return { ret: 0, outs: outs(2, { 1: [t!.rate] }) };
      }
      case 'DAQmxGetTaskNumChans': case 'DAQmxGetReadDigitalLinesBytesPerChan': case 'DAQmxGetWriteDigitalLinesBytesPerChan': {
        const e = needTask(2);
        if (e) return e;
        return { ret: 0, outs: outs(2, { 1: [fn === 'DAQmxGetTaskNumChans' ? t!.chans : t!.lines] }) };
      }
      case 'DAQmxStartTask': {
        const e = needTask(1);
        if (e) return e;
        t!.started = true;
        return { ret: 0, outs: outs(1, {}) };
      }
      case 'DAQmxStopTask': {
        const e = needTask(1);
        if (e) return e;
        t!.started = false;
        return { ret: 0, outs: outs(1, {}) };
      }
      case 'DAQmxClearTask': {
        const e = needTask(1);
        if (e) return e;
        t!.cleared = true;
        return { ret: 0, outs: outs(1, {}) };
      }
      case 'DAQmxWaitUntilTaskDone':
        return needTask(2) ?? { ret: 0, outs: outs(2, {}) };
      case 'DAQmxReadAnalogF64': {
        const e = needTask(8);
        if (e) return e;
        const n = Number(args[1]);
        if (n === 5000) return this.fail(-200284, 'Some or all of the samples requested have not yet been acquired (fake).', 8);
        const flat: number[] = [];
        for (let c = 0; c < t!.chans; c++) for (let s = 0; s < n; s++) flat.push(c * 1000 + s);
        return { ret: 0, outs: outs(8, { 4: flat, 6: [n] }) };
      }
      case 'DAQmxWriteAnalogF64': {
        const e = needTask(8);
        if (e) return e;
        this.analogWritten = init(args[5]);
        return { ret: 0, outs: outs(8, { 6: [Number(args[1])] }) };
      }
      case 'DAQmxReadDigitalLines': {
        const e = needTask(9);
        if (e) return e;
        const n = Number(args[1]);
        const flat: number[] = [];
        for (let c = 0; c < t!.chans; c++) for (let s = 0; s < n * t!.lines; s++) flat.push((c + s) % 2);
        return { ret: 0, outs: outs(9, { 4: flat, 6: [n], 7: [t!.lines] }) };
      }
      case 'DAQmxWriteDigitalLines': {
        const e = needTask(8);
        if (e) return e;
        this.digitalWritten = init(args[5]);
        return { ret: 0, outs: outs(8, { 6: [Number(args[1])] }) };
      }
      case 'DAQmxReadCounterScalarU32': {
        const e = needTask(4);
        if (e) return e;
        return { ret: 0, outs: outs(4, { 2: [42] }) };
      }
      case 'DAQmxGetExtendedErrorInfo':
        return { ret: 0, outs: outs(2, { 0: this.lastError }) };
      case 'DAQmxGetErrorString':
        return { ret: 0, outs: outs(3, { 1: `Error ${String(args[0])} (fake short text)` }) };
      case 'DAQmxGetSysDevNames': {
        const text = this.devices.join(', ');
        if (args[0] === null) return { ret: this.devices.length ? text.length + 1 : 0, outs: outs(2, {}) };
        return { ret: 0, outs: outs(2, { 0: text }) };
      }
      case 'DAQmxGetDevProductType':
        return { ret: 0, outs: outs(3, { 1: this.products[String(args[0])] ?? '' }) };
      default:
        throw new Error(`fake DAQmx has no ${fn}`);
    }
  }
}
