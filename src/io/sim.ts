// Built-in simulated instruments (SIM::DMM, SIM::PSU, SIM::SCOPE). Seeded and deterministic.
// They speak a small SCPI subset through the same Transport interface as real instruments.
import { ClosedError, TimeoutError, type Transport } from './transport';
import type { SimModel } from './resource';

export const SIM_IDN: Record<SimModel, string> = {
  DMM: 'LabFlow,SIM-DMM,0,1.0',
  PSU: 'LabFlow,SIM-PSU,0,1.0',
  SCOPE: 'LabFlow,SIM-SCOPE,0,1.0',
};

export const SIM_DESCRIPTION: Record<SimModel, string> = {
  DMM: 'Simulated digital multimeter',
  PSU: 'Simulated power supply',
  SCOPE: 'Simulated oscilloscope',
};

/** printf `%+.6E`: sign, one digit, six decimals, a signed two-digit exponent. */
export function formatSci(v: number): string {
  const [mant, exp] = Math.abs(v).toExponential(6).toUpperCase().split('E');
  const e = Number(exp);
  const sign = v < 0 ? '-' : '+';
  return `${sign}${mant}E${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
}

/** mulberry32: a small, fast, seeded uniform generator in [0, 1). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A normal sample N(mean, sd) from a uniform generator (Box-Muller). */
function gaussian(rand: () => number, mean: number, sd: number): number {
  const u1 = Math.max(rand(), Number.EPSILON);
  const u2 = rand();
  return mean + sd * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

const SCOPE_SAMPLES = 1000;
const SCOPE_FREQ_HZ = 1000;
const SCOPE_RATE_SPS = 100_000;

/** An IEEE 488.2 definite-length block around `payload` (latin1, one char per byte). */
export function definiteBlock(payload: string): string {
  const len = String(payload.length);
  return `#${len.length}${len}${payload}`;
}

/** The sine every simulated acquisition returns, as numbers from -1 to 1. */
function sineSamples(): number[] {
  const out: number[] = [];
  for (let n = 0; n < SCOPE_SAMPLES; n++) out.push(Math.sin((2 * Math.PI * SCOPE_FREQ_HZ * n) / SCOPE_RATE_SPS));
  return out;
}

export class SimInstrument implements Transport {
  private replies: string[] = [];
  private errors: string[] = [];
  private waiter: { resolve(s: string): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout>; count?: number } | null = null;
  /** Reply bytes, each reply followed by a line feed as a real instrument sends it, for byte reads (readBytes). */
  private raw = '';
  private closed = false;
  private rand: () => number;
  // PSU state
  private volts = 0;
  private amps = 0;
  private output = false;
  // Scope waveform transfer: WAV:FORM / WAV:BYT (SCPI style) and DAT:ENC / DAT:WID (CURVe? style).
  private wavFormat: 'ASC' | 'BYTE' | 'WORD' = 'ASC';
  private wavLsbFirst = false;
  private curveEncoding: 'RIB' | 'RPB' | 'ASCI' = 'RIB';
  private curveWidth: 1 | 2 = 1;

  constructor(readonly model: SimModel, seed = 1) {
    this.rand = mulberry32(seed);
  }

  get idn(): string {
    return SIM_IDN[this.model];
  }

  async write(data: string): Promise<void> {
    if (this.closed) throw new ClosedError();
    // Each line is one program message; semicolons separate commands within it.
    for (const line of data.split(/\r?\n/)) {
      for (const cmd of line.split(';')) {
        const c = cmd.trim();
        if (c) this.execute(c);
      }
    }
  }

  read(opts: { timeoutMs: number; termination: string }): Promise<string> {
    if (this.closed) return Promise.reject(new ClosedError());
    if (this.raw) {
      // A byte read took part of a reply; a text read gets the rest of it.
      const i = this.raw.indexOf('\n');
      const out = i >= 0 ? this.raw.slice(0, i) : this.raw;
      this.raw = i >= 0 ? this.raw.slice(i + 1) : '';
      return Promise.resolve(out);
    }
    const next = this.replies.shift();
    if (next !== undefined) return Promise.resolve(next);
    if (this.waiter) return Promise.reject(new Error('Another read is already waiting on this connection.'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(new TimeoutError());
      }, Math.max(0, opts.timeoutMs));
      this.waiter = { resolve, reject, timer };
    });
  }

  /** Exactly `count` bytes of the replies, each reply ending in a line feed. */
  readBytes(count: number, opts: { timeoutMs: number }): Promise<string> {
    if (this.closed) return Promise.reject(new ClosedError());
    while (this.raw.length < count && this.replies.length) this.raw += this.replies.shift() + '\n';
    if (this.raw.length >= count) return Promise.resolve(this.takeRaw(count));
    if (this.waiter) return Promise.reject(new Error('Another read is already waiting on this connection.'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(new TimeoutError());
      }, Math.max(0, opts.timeoutMs));
      this.waiter = { resolve, reject, timer, count };
    });
  }

  private takeRaw(count: number): string {
    const out = this.raw.slice(0, count);
    this.raw = this.raw.slice(count);
    return out;
  }

  async clear(): Promise<void> {
    this.replies = [];
    this.raw = '';
  }

  async close(): Promise<void> {
    this.closed = true;
    const w = this.waiter;
    if (w) {
      this.waiter = null;
      clearTimeout(w.timer);
      w.reject(new ClosedError());
    }
  }

  private reply(text: string): void {
    const w = this.waiter;
    if (w?.count !== undefined) {
      this.raw += text + '\n';
      if (this.raw.length >= w.count) {
        this.waiter = null;
        clearTimeout(w.timer);
        w.resolve(this.takeRaw(w.count));
      }
      return;
    }
    if (w) {
      this.waiter = null;
      clearTimeout(w.timer);
      w.resolve(text);
    } else {
      this.replies.push(text);
    }
  }

  private execute(cmd: string): void {
    const up = cmd.toUpperCase();
    const [header, ...args] = up.split(/\s+/);
    const arg = args.join(' ');
    if (header === '*IDN?') return this.reply(this.idn);
    if (header === '*OPC?') return this.reply('1');
    if (header === '*RST') return this.reset();
    if (header === '*CLS') {
      this.errors = [];
      return;
    }
    if (/^SYST(EM)?:ERR(OR)?(:NEXT)?\?$/.test(header)) return this.reply(this.errors.shift() ?? '+0,"No error"');
    if (header === '*OPC' || header === '*WAI') return;
    const handled = this.model === 'DMM' ? this.dmm(header) : this.model === 'PSU' ? this.psu(header, arg) : this.scope(header, arg);
    if (!handled) {
      this.errors.push('-113,"Undefined header"');
    }
  }

  private reset(): void {
    this.volts = 0;
    this.amps = 0;
    this.output = false;
  }

  private dmm(h: string): boolean {
    if (/^CONF(IGURE)?(:|$)/.test(h)) return true;
    if (/^(MEAS(URE)?:VOLT(AGE)?(:DC)?\?|READ\?)$/.test(h)) {
      this.reply(formatSci(gaussian(this.rand, 3.3, 0.002)));
      return true;
    }
    return false;
  }

  private psu(h: string, arg: string): boolean {
    const num = (s: string) => {
      const n = Number(s);
      if (!Number.isFinite(n)) {
        this.errors.push('-104,"Data type error"');
        return null;
      }
      return n;
    };
    if (/^(SOUR(CE)?:)?VOLT(AGE)?$/.test(h)) {
      const n = num(arg);
      if (n !== null) this.volts = n;
      return true;
    }
    if (/^(SOUR(CE)?:)?CURR(ENT)?$/.test(h)) {
      const n = num(arg);
      if (n !== null) this.amps = n;
      return true;
    }
    if (/^OUTP(UT)?(:STAT(E)?)?$/.test(h)) {
      if (arg === 'ON' || arg === '1') this.output = true;
      else if (arg === 'OFF' || arg === '0') this.output = false;
      else this.errors.push('-224,"Illegal parameter value"');
      return true;
    }
    if (/^(SOUR(CE)?:)?VOLT(AGE)?\?$/.test(h)) return this.reply(formatSci(this.volts)), true;
    if (/^(SOUR(CE)?:)?CURR(ENT)?\?$/.test(h)) return this.reply(formatSci(this.amps)), true;
    if (/^OUTP(UT)?(:STAT(E)?)?\?$/.test(h)) return this.reply(this.output ? '1' : '0'), true;
    if (/^MEAS(URE)?:VOLT(AGE)?(:DC)?\?$/.test(h)) return this.reply(formatSci(this.output ? this.volts : 0)), true;
    // No load is attached, so the measured current is zero.
    if (/^MEAS(URE)?:CURR(ENT)?(:DC)?\?$/.test(h)) return this.reply(formatSci(0)), true;
    return false;
  }

  private scope(h: string, arg: string): boolean {
    if (this.scopeTransfer(h, arg)) return true;
    // Set-up commands are accepted and have no effect: the waveform is always the same sine.
    if (/^:?(CHAN(NEL)?\d+:(SCAL(E)?|COUP(LING)?|DISP(LAY)?)|TIM(EBASE)?(:MAIN)?:SCAL(E)?|TRIG(GER)?(:EDGE?)?:(LEV(EL)?|SOUR(CE)?)|WAV(EFORM)?:(SOUR(CE)?|FORM(AT)?|MODE))$/.test(h)) return true;
    if (/^:?WAV(EFORM)?:XINC(REMENT)?\?$/.test(h)) return this.reply(formatSci(1 / SCOPE_RATE_SPS)), true;
    if (/^:?WAV(EFORM)?:DATA\?$/.test(h)) {
      const v = sineSamples();
      if (this.wavFormat === 'ASC') return this.reply(v.map(formatSci).join(',')), true;
      // BYTE: unsigned, 128 is zero volts. WORD: signed 16-bit, most significant byte first unless WAV:BYT LSBF.
      if (this.wavFormat === 'BYTE') return this.reply(definiteBlock(Buffer.from(v.map((x) => Math.round(128 + 100 * x))).toString('latin1'))), true;
      const buf = Buffer.alloc(v.length * 2);
      v.forEach((x, i) => (this.wavLsbFirst ? buf.writeInt16LE(Math.round(25000 * x), i * 2) : buf.writeInt16BE(Math.round(25000 * x), i * 2)));
      return this.reply(definiteBlock(buf.toString('latin1'))), true;
    }
    if (/^:?CURV(E)?\?$/.test(h)) {
      const v = sineSamples();
      const full = this.curveWidth === 1 ? 100 : 25000;
      const ints = v.map((x) => Math.round(full * x));
      if (this.curveEncoding === 'ASCI') return this.reply(ints.join(',')), true;
      // RIBinary is signed, RPBinary unsigned (offset by half the range); both most significant byte first.
      const buf = Buffer.alloc(ints.length * this.curveWidth);
      ints.forEach((x, i) => {
        if (this.curveWidth === 1) this.curveEncoding === 'RIB' ? buf.writeInt8(x, i) : buf.writeUInt8(x + 128, i);
        else this.curveEncoding === 'RIB' ? buf.writeInt16BE(x, i * 2) : buf.writeUInt16BE(x + 32768, i * 2);
      });
      return this.reply(definiteBlock(buf.toString('latin1'))), true;
    }
    return false;
  }

  /** Waveform transfer settings. Unknown values are a -224 error, as on a real scope. */
  private scopeTransfer(h: string, arg: string): boolean {
    const bad = () => this.errors.push('-224,"Illegal parameter value"');
    if (/^:?WAV(EFORM)?:FORM(AT)?$/.test(h)) {
      if (/^ASC(II)?$/.test(arg)) this.wavFormat = 'ASC';
      else if (arg === 'BYTE') this.wavFormat = 'BYTE';
      else if (arg === 'WORD') this.wavFormat = 'WORD';
      else bad();
      return true;
    }
    if (/^:?WAV(EFORM)?:BYT(EORDER)?$/.test(h)) {
      if (arg === 'LSBF' || arg === 'MSBF') this.wavLsbFirst = arg === 'LSBF';
      else bad();
      return true;
    }
    if (/^:?DAT(A)?:ENC(DG)?$/.test(h)) {
      if (/^RIB(INARY)?$/.test(arg)) this.curveEncoding = 'RIB';
      else if (/^RPB(INARY)?$/.test(arg)) this.curveEncoding = 'RPB';
      else if (/^ASCI(I)?$/.test(arg)) this.curveEncoding = 'ASCI';
      else bad();
      return true;
    }
    if (/^:?DAT(A)?:WID(TH)?$/.test(h)) {
      if (arg === '1' || arg === '2') this.curveWidth = Number(arg) as 1 | 2;
      else bad();
      return true;
    }
    return false;
  }
}
