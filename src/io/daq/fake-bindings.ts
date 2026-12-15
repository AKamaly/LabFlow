// Test-only: FfiBinding fakes that answer the LJM and uldaq calls the drivers make, in plain JS.
// They follow the libraries' documented behaviour (return codes, interleaved stream data, in/out values).
import { protoName, type FfiArg, type FfiBinding, type FfiCallResult, type FfiLibSpec, type FfiMemType } from '../ffi';

type Mem = { $mem: FfiMemType; n: number; init?: unknown[] | string; keep?: string };
const init = (a: FfiArg): unknown[] => ((a as Mem).init as unknown[] | undefined) ?? [];
const outs = (n: number, at: Record<number, unknown>): unknown[] => Array.from({ length: n }, (_, i) => (i in at ? at[i] : null));

/** LJM_ErrorToString text for the codes the tests use (from LabJack's ljm_constants). */
export const LJM_ERROR_TEXT: Record<number, string> = { 1227: 'LJME_DEVICE_NOT_FOUND', 1224: 'LJME_DEVICE_NOT_OPEN', 1223: 'LJME_INVALID_HANDLE' };

export class FakeLjmBinding implements FfiBinding {
  calls: { fn: string; args: FfiArg[]; lib: FfiLibSpec }[] = [];
  regs = new Map<string, number>([['PRODUCT_ID', 7], ['SERIAL_NUMBER', 470012345], ['AIN0', 1.25], ['AIN1', -0.5], ['FIO0', 1]]);
  /** Return code for the next eReadNames calls after open (0 = success). */
  readError = 0;
  openError = 0;
  gen = 1;
  private stream: { n: number; perRead: number; k: number } | undefined;

  generation(): number | undefined {
    return this.gen;
  }

  async readKept(): Promise<unknown[]> {
    throw new Error('LJM keeps no memory');
  }

  async freeKept(): Promise<void> {}

  /** The rate a T7-like device picks: its clock divides 1 MHz. */
  static actualRate(rate: number): number {
    return 1e6 / Math.round(1e6 / rate);
  }

  async call(lib: FfiLibSpec, proto: string, args: FfiArg[]): Promise<FfiCallResult> {
    const fn = protoName(proto);
    this.calls.push({ fn, args, lib });
    switch (fn) {
      case 'LJM_Open':
        return { ret: this.openError, outs: outs(4, { 3: [this.openError ? 0 : 1] }) };
      case 'LJM_eReadNames': {
        const names = args[2] as string[];
        const isIdentify = names[0] === 'PRODUCT_ID';
        if (this.readError && !isIdentify) return { ret: this.readError, outs: outs(5, { 3: names.map(() => 0), 4: [0] }) };
        return { ret: 0, outs: outs(5, { 3: names.map((n) => this.regs.get(n) ?? 0), 4: [-2] }) };
      }
      case 'LJM_eWriteNames': {
        const names = args[2] as string[];
        names.forEach((n, i) => this.regs.set(n, Number(init(args[3])[i])));
        return { ret: 0, outs: outs(5, { 3: init(args[3]), 4: [-2] }) };
      }
      case 'LJM_NamesToAddresses': {
        const names = args[1] as string[];
        return { ret: 0, outs: outs(4, { 2: names.map((n) => 2 * Number(/\d+$/.exec(n)?.[0] ?? 0)), 3: names.map(() => 3) }) };
      }
      case 'LJM_eStreamStart': {
        this.stream = { n: Number(args[2]), perRead: Number(args[1]), k: 0 };
        return { ret: 0, outs: outs(5, { 3: init(args[3]), 4: [FakeLjmBinding.actualRate(Number(init(args[4])[0]))] }) };
      }
      case 'LJM_eStreamRead': {
        const s = this.stream!;
        const flat: number[] = [];
        for (let j = 0; j < s.perRead; j++) for (let c = 0; c < s.n; c++) flat.push(c * 1000 + s.k + j);
        s.k += s.perRead;
        return { ret: 0, outs: outs(4, { 1: flat, 2: [3], 3: [4] }) };
      }
      case 'LJM_eStreamStop':
        this.stream = undefined;
        return { ret: 0, outs: outs(2, {}) };
      case 'LJM_Close':
        return { ret: 0, outs: outs(1, {}) };
      case 'LJM_ErrorToString':
        return { ret: null, outs: outs(2, { 1: LJM_ERROR_TEXT[Number(args[0])] ?? `LJM error ${String(args[0])}` }) };
      default:
        throw new Error(`fake LJM has no ${fn}`);
    }
  }
}
