// Timed loop (`loop.timed`): a While loop whose iterations start on a fixed period, on the run's abort-aware
// clock. Inside, `@in` gives `i`, `late` and `actualMs`; `@out` takes `stop`, like a While loop.
//
// Timing rule: iteration k is due at start + offsetMs + k * periodMs. An iteration that is ready before its
// due time waits for it. One that starts inside its own period (a few ms of timer jitter) runs at once and
// is on time. When the previous iteration ran past one or more whole periods, those periods are skipped:
// the loop waits for the next period boundary of the original schedule and runs that iteration with
// `late` true. `actualMs` is the measured time since the previous iteration started (0 for the first).
// `priority` is kept for the editor and for future hosts; on macOS the timing is best effort (Node timers on a
// shared event loop, no real-time scheduling).
import { z } from 'zod';
import type { DataType } from '../../shared/types/datatype';
import { abortError } from '../clock';
import type { Call, ExecFrame, ExecNode, Runtime } from '../exec';
import type { StructureKindDef } from './api';
import { releaseLeases } from './inplace';
import { collectLimitError } from './collect-limit';
import { collectTunnels, keepRegisters, registerOutputs, startRegisters, tunnelCollectors } from './registers';

/** Same as the built-in loops: yield to the event loop this often when no iteration slept. */
const YIELD_EVERY = 1000;

const BOOL: DataType = { k: 'bool' };
const F64: DataType = { k: 'f64' };

export const timingSchema = z.object({
  periodMs: z.number().positive().default(10),
  offsetMs: z.number().min(0).default(0),
  priority: z.number().int().min(1).max(65535).default(100),
});
export type Timing = z.infer<typeof timingSchema>;

interface TimedConfig extends Timing { lateIn: number; actualIn: number }

export const timedLoop: StructureKindDef = {
  kind: 'loop.timed',
  title: 'Timed Loop',
  doc: 'Runs its frame again and again on a fixed period until stop is true, like a While Loop with a clock. Period, '
    + 'offset (the wait before the first iteration) and priority are set on the loop. Inside, i counts iterations, '
    + 'late is true when the loop fell behind and skipped one or more periods to catch up, and actual (ms) is the '
    + 'measured time since the previous iteration began. Timing is best effort on macOS: the loop uses ordinary '
    + 'timers on a shared event loop, so expect a millisecond or two of jitter and treat priority as a hint.',
  compile(api, dn, inc, wt) {
    const t = timingSchema.safeParse(dn.config ?? {});
    if (!t.success) {
      const issue = t.error.issues[0];
      api.err('bad-config', `${api.titleOf(dn)}: bad settings: ${issue.path.join('.')}: ${issue.message}`, { nodeId: dn.id });
      return { node: api.shell(dn, 'ext'), ok: false };
    }
    const r = api.buildStructure(dn, inc, wt, { role: 'while', extraIn: [['late', BOOL], ['actualMs', F64]] });
    const f = r.node.struct?.frames[0];
    const cfg: TimedConfig = { ...t.data, lateIn: f ? f.inPorts.indexOf('late') : -1, actualIn: f ? f.inPorts.indexOf('actualMs') : -1 };
    r.node.config = { ...r.node.config, ...cfg };
    r.node.role = 'ext';
    return r;
  },
  run: runTimedLoop,
};

async function runTimedLoop(n: ExecNode, ins: unknown[], at: ExecFrame, call: Call, rt: Runtime): Promise<unknown[]> {
  const s = n.struct!;
  const cfg = n.config as TimedConfig;
  const frame = s.frames[0];
  const { clock, signal } = call.ctx;
  const period = cfg.periodMs;

  const lists = s.inTunnels.map((t) => (t.mode === 'index' ? (Array.isArray(ins[t.outerIn]) ? (ins[t.outerIn] as unknown[]) : []) : null));
  const sr = startRegisters(n, ins, at, call);   // uninitialized registers carry over (registers.ts)
  releaseLeases(sr);   // a value from outside is never edited in place (structures/inplace.ts)
  const collect = tunnelCollectors(s);
  const last = s.outTunnels.map((t) => t.default);
  const base = new Array(frame.inPorts.length);
  for (const t of s.inTunnels) if (t.frameIn[0] >= 0) base[t.frameIn[0]] = ins[t.outerIn];
  const indexed = s.inTunnels.flatMap((t, k) => (lists[k] && t.frameIn[0] >= 0 ? [{ fi: t.frameIn[0], list: lists[k]!, d: t.elemDefault }] : []));

  let due = clock.now() + cfg.offsetMs;
  let prevStart = NaN;
  let sinceSleep = 0;
  for (let i = 0; ; i++) {
    if (signal.aborted) throw abortError(signal);
    let late = false;
    let now = clock.now();
    if (now >= due + period) {
      // Fell behind by at least one whole period: skip the missed periods, keep the original schedule.
      due += Math.ceil((now - due) / period) * period;
      late = true;
    }
    if (now < due) {
      await clock.sleep(due - now, signal);
      now = clock.now();
      sinceSleep = 0;
    } else if (++sinceSleep >= YIELD_EVERY) {
      // Always behind: still give Abort a turn now and then.
      sinceSleep = 0;
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (signal.aborted) throw abortError(signal);
    }
    const inVals = base.slice();
    for (const x of indexed) inVals[x.fi] = i < x.list.length ? x.list[i] : x.d;
    for (let k = 0; k < s.shifts.length; k++) {
      const fi = s.shifts[k].frameIn;
      if (fi >= 0) inVals[fi] = sr[k];
    }
    if (s.iIn >= 0) inVals[s.iIn] = i;
    if (cfg.lateIn >= 0) inVals[cfg.lateIn] = late;
    if (cfg.actualIn >= 0) inVals[cfg.actualIn] = Number.isNaN(prevStart) ? 0 : now - prevStart;
    prevStart = now;
    due += period;

    const o = await rt.runFrame(frame, inVals, call);

    for (let k = 0; k < s.shifts.length; k++) {
      const fo = s.shifts[k].frameOut;
      if (fo >= 0) sr[k] = o[fo];
    }
    collectTunnels(s, o, collect, last, () => collectLimitError(n, at, call));
    if ((o[s.stopOut] === true) === s.stopWhen) break;
  }
  releaseLeases(sr);   // the values leave the loop: nobody edits them in place any more
  keepRegisters(n, sr, at, call);

  const outs = n.outDefaults.slice();
  s.outTunnels.forEach((t, k) => {
    outs[t.outerOut] = collect[k] ?? last[k];
  });
  registerOutputs(s, sr, outs);
  return outs;
}
