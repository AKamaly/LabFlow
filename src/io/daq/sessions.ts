// Open DAQ devices, by session id. A session id is text on a session wire, such as "daq-labjack:3".
// Every device opened during a run is closed when that run ends or is aborted (the run's signal fires both times).
import { DAQ_ERR, DaqError, type DaqDevice } from './types';

interface Entry {
  device: DaqDevice;
  runId: string;
  pack: string;
  /** Set by scanStart: when the scan began (clock ms), its rate and how many scans have been read. */
  scan?: { t0: number; rate: number; read: number };
}

export class DaqSessions {
  private entries = new Map<string, Entry>();
  private watched = new Set<string>();
  private seq = 0;

  /**
   * Registers an open device for this run and returns its session id. The device closes when the run ends:
   * `runSignal` when given (inside an async job `signal` is the job's), else `signal`.
   */
  add(pack: string, device: DaqDevice, run: { runId: string; signal: AbortSignal; runSignal?: AbortSignal }): string {
    const id = `${pack}:${++this.seq}`;
    this.entries.set(id, { device, runId: run.runId, pack });
    if (!this.watched.has(run.runId)) {
      this.watched.add(run.runId);
      const onEnd = () => void this.closeRun(run.runId);
      const ends = run.runSignal ?? run.signal;
      if (ends.aborted) queueMicrotask(onEnd);
      else ends.addEventListener('abort', onEnd, { once: true });
    }
    return id;
  }

  /** The entry for a session id on a wire, checked to belong to `pack`. */
  entry(pack: string, id: unknown): Entry {
    if (typeof id !== 'string' || id === '') throw new DaqError(DAQ_ERR.session, 'No open DAQ device. Wire the session from Open.');
    const e = this.entries.get(id);
    if (!e) {
      if (!id.startsWith(`${pack}:`)) throw new DaqError(DAQ_ERR.session, `Session ${id} is not a ${pack} device session.`);
      throw new DaqError(DAQ_ERR.session, `DAQ session ${id} is closed or unknown.`);
    }
    if (e.pack !== pack) throw new DaqError(DAQ_ERR.session, `Session ${id} is not a ${pack} device session.`);
    return e;
  }

  /** Closes and forgets one session. */
  async close(id: string): Promise<void> {
    const e = this.entries.get(id);
    if (!e) return;
    this.entries.delete(id);
    await e.device.close();
  }

  /** Closes every device a run opened. Errors are dropped: the run is over and the device may already be gone. */
  async closeRun(runId: string): Promise<void> {
    this.watched.delete(runId);
    const ids = [...this.entries].filter(([, e]) => e.runId === runId).map(([id]) => id);
    await Promise.all(ids.map((id) => this.close(id).catch(() => {})));
  }

  /** Session ids still open (for tests and diagnostics). */
  open(): string[] {
    return [...this.entries.keys()];
  }
}

/** The table both DAQ packs use in the engine process. */
export const daqSessions = new DaqSessions();
