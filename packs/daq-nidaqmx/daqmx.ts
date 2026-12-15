// NI-DAQmx driver (experimental). It calls the public DAQmx C API in the user's installed driver (nicaiu.dll on
// Windows, libnidaqmx.so on Linux) through an FfiBinding, which is the native host process in the app. NI ships no
// DAQmx driver for macOS, so on a Mac every node that needs the library says so.
//
// Function names, signatures and constant values follow NI's public C API reference. Nothing here was run against
// a real driver or device: only against fake libraries with the same function names (see docs/DAQ.md).
import { defaultBinding, findLibrary, LibraryMissingError, type FfiArg, type FfiBinding, type FfiCallResult, type FfiLibSpec, type VendorLibrary } from '../../src/io/ffi';
import { DAQ_ERR, DaqError } from '../../src/io/daq/types';

export const DAQMX_LIBRARY: VendorLibrary = {
  name: 'NI-DAQmx',
  candidates: {
    win32: ['C:\\Windows\\System32\\nicaiu.dll'],
    linux: ['/usr/lib/x86_64-linux-gnu/libnidaqmx.so', '/usr/lib64/libnidaqmx.so', '/usr/lib/libnidaqmx.so', '/usr/local/lib/libnidaqmx.so'],
  },
  envVar: 'LABFLOW_NIDAQMX_LIBRARY',
  installFrom: "NI's website (the NI-DAQmx driver)",
};

export const MACOS_MESSAGE = 'NI-DAQmx is not available on macOS: NI publishes the driver for Windows and Linux only. '
  + 'Run this program on a Windows or Linux computer that has NI-DAQmx installed.';

/**
 * The DAQmx functions this driver calls, as C prototypes. TaskHandle is a pointer; it is passed as uint64_t, which
 * is the same size and register class on every 64-bit platform LabFlow runs on. bool32 is uint32_t.
 */
export const DAQMX_PROTOS = {
  createTask: 'int32_t DAQmxCreateTask(const char *taskName, uint64_t *taskHandle)',
  createAIVoltage: 'int32_t DAQmxCreateAIVoltageChan(uint64_t taskHandle, const char *physicalChannel, const char *nameToAssignToChannel, int32_t terminalConfig, double minVal, double maxVal, int32_t units, const char *customScaleName)',
  createAOVoltage: 'int32_t DAQmxCreateAOVoltageChan(uint64_t taskHandle, const char *physicalChannel, const char *nameToAssignToChannel, double minVal, double maxVal, int32_t units, const char *customScaleName)',
  createDI: 'int32_t DAQmxCreateDIChan(uint64_t taskHandle, const char *lines, const char *nameToAssignToLines, int32_t lineGrouping)',
  createDO: 'int32_t DAQmxCreateDOChan(uint64_t taskHandle, const char *lines, const char *nameToAssignToLines, int32_t lineGrouping)',
  createCIEdges: 'int32_t DAQmxCreateCICountEdgesChan(uint64_t taskHandle, const char *counter, const char *nameToAssignToChannel, int32_t edge, uint32_t initialCount, int32_t countDirection)',
  cfgSampClk: 'int32_t DAQmxCfgSampClkTiming(uint64_t taskHandle, const char *source, double rate, int32_t activeEdge, int32_t sampleMode, uint64_t sampsPerChanToAcquire)',
  start: 'int32_t DAQmxStartTask(uint64_t taskHandle)',
  stop: 'int32_t DAQmxStopTask(uint64_t taskHandle)',
  clear: 'int32_t DAQmxClearTask(uint64_t taskHandle)',
  waitUntilDone: 'int32_t DAQmxWaitUntilTaskDone(uint64_t taskHandle, double timeToWait)',
  readAnalogF64: 'int32_t DAQmxReadAnalogF64(uint64_t taskHandle, int32_t numSampsPerChan, double timeout, uint32_t fillMode, double *readArray, uint32_t arraySizeInSamps, int32_t *sampsPerChanRead, void *reserved)',
  writeAnalogF64: 'int32_t DAQmxWriteAnalogF64(uint64_t taskHandle, int32_t numSampsPerChan, uint32_t autoStart, double timeout, uint32_t dataLayout, const double *writeArray, int32_t *sampsPerChanWritten, void *reserved)',
  readDigitalLines: 'int32_t DAQmxReadDigitalLines(uint64_t taskHandle, int32_t numSampsPerChan, double timeout, uint32_t fillMode, uint8_t *readArray, uint32_t arraySizeInBytes, int32_t *sampsPerChanRead, int32_t *numBytesPerSamp, void *reserved)',
  writeDigitalLines: 'int32_t DAQmxWriteDigitalLines(uint64_t taskHandle, int32_t numSampsPerChan, uint32_t autoStart, double timeout, uint32_t dataLayout, const uint8_t *writeArray, int32_t *sampsPerChanWritten, void *reserved)',
  readCounterU32: 'int32_t DAQmxReadCounterScalarU32(uint64_t taskHandle, double timeout, uint32_t *value, void *reserved)',
  getNumChans: 'int32_t DAQmxGetTaskNumChans(uint64_t taskHandle, uint32_t *data)',
  getSampClkRate: 'int32_t DAQmxGetSampClkRate(uint64_t taskHandle, double *data)',
  getReadDigBytes: 'int32_t DAQmxGetReadDigitalLinesBytesPerChan(uint64_t taskHandle, uint32_t *data)',
  getWriteDigBytes: 'int32_t DAQmxGetWriteDigitalLinesBytesPerChan(uint64_t taskHandle, uint32_t *data)',
  extendedError: 'int32_t DAQmxGetExtendedErrorInfo(char *errorString, uint32_t bufferSize)',
  errorString: 'int32_t DAQmxGetErrorString(int32_t errorCode, char *errorString, uint32_t bufferSize)',
  sysDevNames: 'int32_t DAQmxGetSysDevNames(char *data, uint32_t bufferSize)',
  devProductType: 'int32_t DAQmxGetDevProductType(const char *device, char *data, uint32_t bufferSize)',
} as const;

/** DAQmx constants (DAQmx_Val_*), by the names the nodes offer. */
export const TERMINAL_CONFIG = { DEFAULT: -1, RSE: 10083, NRSE: 10078, DIFF: 10106, PSEUDO_DIFF: 12529 } as const;
export const EDGE = { RISING: 10280, FALLING: 10171 } as const;
export const SAMPLE_MODE = { FINITE: 10178, CONTINUOUS: 10123 } as const;
export const COUNT_DIRECTION = { UP: 10128, DOWN: 10124, EXTERNAL: 10326 } as const;
export const LINE_GROUPING = { PER_LINE: 0, ALL_LINES: 1 } as const;
const VOLTS = 10348;
const GROUP_BY_CHANNEL = 0;

const ERROR_BUFFER = 2048;
const MAX_SAMPLES = 16 * 1024 * 1024;

export type TaskKind = 'ai' | 'ao' | 'di' | 'do' | 'ci';

/** Thin DAQmx wrapper: calls by name and turns negative return codes into readable errors. */
export class Daqmx {
  constructor(readonly binding: FfiBinding, readonly lib: FfiLibSpec) {}

  call(fn: keyof typeof DAQMX_PROTOS, args: FfiArg[], signal?: AbortSignal): Promise<FfiCallResult> {
    return this.binding.call(this.lib, DAQMX_PROTOS[fn], args, { signal });
  }

  /** DAQmxGetExtendedErrorInfo (the detail of the last error), else DAQmxGetErrorString for the code, else ''. */
  async errorText(code: number): Promise<string> {
    const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
    try {
      const r = await this.call('extendedError', [{ $mem: 'char', n: ERROR_BUFFER }, ERROR_BUFFER]);
      const text = clean(r.outs[0]);
      if (text) return text;
    } catch { /* fall through to the short text */ }
    try {
      const r = await this.call('errorString', [code, { $mem: 'char', n: ERROR_BUFFER }, ERROR_BUFFER]);
      return clean(r.outs[1]);
    } catch {
      return '';
    }
  }

  /** A negative return code is an error (DAQmxFailed). A positive one is a warning: the call still did its work. */
  async check(r: FfiCallResult, fn: string, code: number = DAQ_ERR.vendor): Promise<void> {
    const rc = Number(r.ret);
    if (!(rc < 0)) return;
    const text = await this.errorText(rc);
    throw new DaqError(code, `${fn} failed: DAQmx error ${rc}${text ? ` (${text})` : ''}.`);
  }

  /** Calls and checks in one step; returns the result. */
  async run(fn: keyof typeof DAQMX_PROTOS, args: FfiArg[], signal?: AbortSignal, code: number = DAQ_ERR.vendor): Promise<FfiCallResult> {
    const r = await this.call(fn, args, signal);
    await this.check(r, DAQMX_PROTOS[fn].replace(/^.*?(DAQmx\w+)\(.*$/, '$1'), code);
    return r;
  }
}

/** The library file, or a DaqError 5801. On macOS the message says DAQmx does not exist there. */
export function locateDaqmx(override?: string, platform: NodeJS.Platform = process.platform): string {
  try {
    return findLibrary(DAQMX_LIBRARY, { override, platform });
  } catch (e) {
    if (e instanceof LibraryMissingError) {
      throw new DaqError(DAQ_ERR.notInstalled, platform === 'darwin' && !override?.trim() ? MACOS_MESSAGE : e.message);
    }
    throw e;
  }
}

export function openDaqmx(library: string | undefined, binding?: FfiBinding): Daqmx {
  const path = locateDaqmx(library);
  return new Daqmx(binding ?? defaultBinding('The NI-DAQmx library'), { path });
}

/** One DAQmx task, held by a session id. */
export class DaqmxTask {
  readonly generation: number | undefined;
  closed = false;
  /** Sample clock rate in S/s once Configure Sample Clock Timing has run (the rate the driver chose). */
  rate: number | undefined;
  readonly kinds = new Set<TaskKind>();

  constructor(readonly api: Daqmx, readonly handle: number, readonly name: string) {
    this.generation = api.binding.generation();
  }

  get label(): string {
    return this.name ? `NI-DAQmx task "${this.name}"` : 'The NI-DAQmx task';
  }

  alive(): void {
    if (this.closed) throw new DaqError(DAQ_ERR.session, `${this.label} is cleared.`);
    if (this.api.binding.generation() !== this.generation) {
      throw new DaqError(DAQ_ERR.session, `The connection to ${this.label} was lost because the native library host restarted. Create the task again.`);
    }
  }

  private u32(fn: 'getNumChans' | 'getReadDigBytes' | 'getWriteDigBytes', signal: AbortSignal): Promise<number> {
    return this.api.run(fn, [this.handle, { $mem: 'u32', n: 1 }], signal).then((r) => (r.outs[1] as number[])[0]);
  }

  numChans(signal: AbortSignal): Promise<number> {
    return this.u32('getNumChans', signal);
  }

  /** Stops and clears the task. Never throws: the task may already be gone. */
  async clear(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    // A restarted host means the old process, and with it this task, is already gone.
    if (this.api.binding.generation() !== this.generation) return;
    await this.api.call('stop', [this.handle]).catch(() => {});
    await this.api.call('clear', [this.handle]).catch(() => {});
  }

  async addChannels(kind: TaskKind, fn: Parameters<Daqmx['run']>[0], args: FfiArg[], signal: AbortSignal): Promise<void> {
    this.alive();
    await this.api.run(fn, [this.handle, ...args], signal);
    this.kinds.add(kind);
  }

  async configureTiming(source: string, rate: number, mode: keyof typeof SAMPLE_MODE, edge: keyof typeof EDGE, samples: number, signal: AbortSignal): Promise<number> {
    this.alive();
    await this.api.run('cfgSampClk', [this.handle, source, rate, EDGE[edge], SAMPLE_MODE[mode], samples], signal);
    // The driver may pick a rate close to the one asked for; read back what it chose.
    try {
      const r = await this.api.run('getSampClkRate', [this.handle, { $mem: 'f64', n: 1 }], signal);
      this.rate = (r.outs[1] as number[])[0];
    } catch (e) {
      if (signal.aborted) throw e;
      this.rate = rate;
    }
    return this.rate;
  }

  async simple(fn: 'start' | 'stop', signal: AbortSignal): Promise<void> {
    this.alive();
    await this.api.run(fn, [this.handle], signal);
  }

  async waitUntilDone(timeout: number, signal: AbortSignal): Promise<void> {
    this.alive();
    await this.api.run('waitUntilDone', [this.handle, timeout], signal);
  }

  /** Reads `samples` samples of every channel, as one list per channel. */
  async readAnalog(samples: number, timeout: number, signal: AbortSignal): Promise<number[][]> {
    this.alive();
    const chans = await this.numChans(signal);
    const total = chans * samples;
    if (total > MAX_SAMPLES) throw new DaqError(DAQ_ERR.input, `${chans} channels of ${samples} samples is over the limit of ${MAX_SAMPLES} values in one read. Read fewer samples at a time.`);
    const r = await this.api.run('readAnalogF64', [this.handle, samples, timeout, GROUP_BY_CHANNEL, { $mem: 'f64', n: total }, total, { $mem: 'i32', n: 1 }, null], signal);
    const got = (r.outs[6] as number[])[0];
    if (got !== samples) throw new DaqError(DAQ_ERR.scan, `DAQmxReadAnalogF64 returned ${got} of ${samples} samples per channel.`);
    return split(r.outs[4] as number[], chans);
  }

  /** Writes channel-major data: `perChan` samples for each channel. Returns samples written per channel. */
  async writeAnalog(flat: number[], perChan: number, autoStart: boolean, timeout: number, signal: AbortSignal): Promise<number> {
    this.alive();
    const r = await this.api.run('writeAnalogF64', [this.handle, perChan, autoStart ? 1 : 0, timeout, GROUP_BY_CHANNEL,
      { $mem: 'f64', n: flat.length, init: flat }, { $mem: 'i32', n: 1 }, null], signal);
    return (r.outs[6] as number[])[0];
  }

  async readDigital(samples: number, timeout: number, signal: AbortSignal): Promise<number[][]> {
    this.alive();
    const chans = await this.numChans(signal);
    const perChan = await this.u32('getReadDigBytes', signal).catch((e) => {
      if (signal.aborted) throw e;
      return 1;
    });
    const total = chans * perChan * samples;
    if (total > MAX_SAMPLES) throw new DaqError(DAQ_ERR.input, `That read is over the limit of ${MAX_SAMPLES} values. Read fewer samples at a time.`);
    const r = await this.api.run('readDigitalLines', [this.handle, samples, timeout, GROUP_BY_CHANNEL, { $mem: 'u8', n: total }, total,
      { $mem: 'i32', n: 1 }, { $mem: 'i32', n: 1 }, null], signal);
    const got = (r.outs[6] as number[])[0];
    const bytes = (r.outs[7] as number[])[0];
    if (got !== samples || bytes !== perChan) throw new DaqError(DAQ_ERR.scan, `DAQmxReadDigitalLines returned ${got} of ${samples} samples with ${bytes} lines per channel (expected ${perChan}).`);
    return split(r.outs[4] as number[], chans);
  }

  /** How many lines (values per sample) each channel takes when writing. */
  async writeLinesPerChannel(signal: AbortSignal): Promise<{ chans: number; lines: number }> {
    this.alive();
    const chans = await this.numChans(signal);
    const lines = await this.u32('getWriteDigBytes', signal).catch((e) => {
      if (signal.aborted) throw e;
      return 1;
    });
    return { chans, lines };
  }

  async writeDigital(flat: number[], samples: number, autoStart: boolean, timeout: number, signal: AbortSignal): Promise<number> {
    this.alive();
    const r = await this.api.run('writeDigitalLines', [this.handle, samples, autoStart ? 1 : 0, timeout, GROUP_BY_CHANNEL,
      { $mem: 'u8', n: flat.length, init: flat }, { $mem: 'i32', n: 1 }, null], signal);
    return (r.outs[6] as number[])[0];
  }

  async readCounter(timeout: number, signal: AbortSignal): Promise<number> {
    this.alive();
    const r = await this.api.run('readCounterU32', [this.handle, timeout, { $mem: 'u32', n: 1 }, null], signal);
    return (r.outs[2] as number[])[0];
  }
}

/** A flat channel-major array as one list per channel. */
export function split(flat: number[], chans: number): number[][] {
  const per = chans > 0 ? Math.floor(flat.length / chans) : 0;
  return Array.from({ length: chans }, (_, c) => flat.slice(c * per, (c + 1) * per));
}

/** Creates a task. Throws DaqError 5802 when DAQmx refuses the name. */
export async function createTask(api: Daqmx, name: string, signal: AbortSignal): Promise<DaqmxTask> {
  const r = await api.run('createTask', [name, { $mem: 'u64', n: 1 }], signal, DAQ_ERR.open);
  return new DaqmxTask(api, (r.outs[1] as number[])[0], name);
}

/** Device names (DAQmxGetSysDevNames) with their product types. */
export async function listDevices(api: Daqmx, signal: AbortSignal): Promise<{ name: string; product: string }[]> {
  // With no buffer, DAQmx returns how many characters the list needs (0 when there are no devices).
  const size = await api.run('sysDevNames', [null, 0], signal);
  const need = Number(size.ret);
  if (!(need > 0)) return [];
  const r = await api.run('sysDevNames', [{ $mem: 'char', n: need + 1 }, need + 1], signal);
  const names = String(r.outs[0] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const out: { name: string; product: string }[] = [];
  for (const name of names) {
    let product = '';
    try {
      const p = await api.call('devProductType', [name, { $mem: 'char', n: 256 }, 256], signal);
      if (!(Number(p.ret) < 0)) product = String(p.outs[1] ?? '').trim();
    } catch (e) {
      if (signal.aborted) throw e;
    }
    out.push({ name, product });
  }
  return out;
}

export { VOLTS };

/** Open tasks by session id. Every task a run created is cleared when the run ends or is aborted. */
export class DaqmxTasks {
  private entries = new Map<string, { task: DaqmxTask; runId: string }>();
  private watched = new Set<string>();
  private seq = 0;
  static readonly PREFIX = 'daq-nidaqmx';

  add(task: DaqmxTask, run: { runId: string; signal: AbortSignal; runSignal?: AbortSignal }): string {
    const id = `${DaqmxTasks.PREFIX}:${++this.seq}`;
    this.entries.set(id, { task, runId: run.runId });
    if (!this.watched.has(run.runId)) {
      this.watched.add(run.runId);
      const onEnd = () => void this.closeRun(run.runId);
      const ends = run.runSignal ?? run.signal;
      if (ends.aborted) queueMicrotask(onEnd);
      else ends.addEventListener('abort', onEnd, { once: true });
    }
    return id;
  }

  task(id: unknown): DaqmxTask {
    if (typeof id !== 'string' || id === '') throw new DaqError(DAQ_ERR.session, 'No NI-DAQmx task. Wire the session from Create Task.');
    const e = this.entries.get(id);
    if (!e) {
      if (!id.startsWith(`${DaqmxTasks.PREFIX}:`)) throw new DaqError(DAQ_ERR.session, `Session ${id} is not an NI-DAQmx task session.`);
      throw new DaqError(DAQ_ERR.session, `NI-DAQmx task session ${id} is cleared or unknown.`);
    }
    return e.task;
  }

  async clear(id: string): Promise<void> {
    const e = this.entries.get(id);
    if (!e) return;
    this.entries.delete(id);
    await e.task.clear();
  }

  async closeRun(runId: string): Promise<void> {
    this.watched.delete(runId);
    const ids = [...this.entries].filter(([, e]) => e.runId === runId).map(([id]) => id);
    await Promise.all(ids.map((id) => this.clear(id).catch(() => {})));
  }

  open(): string[] {
    return [...this.entries.keys()];
  }
}

export const daqmxTasks = new DaqmxTasks();
