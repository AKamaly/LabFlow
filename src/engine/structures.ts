// Structure runners: For and While loops with tunnels and shift registers, Case and Sequence.
// They extend the scheduler's frame runner; there is no public API beyond runStructure.
import { abortError } from './clock';
import { runEventStructure } from './events';
import { RunFailure, type Call, type ExecFrame, type ExecNode, type ExecStruct, type Runtime } from './exec';
import { structureKind } from './structures/kinds';
import { releaseLeases } from './structures/inplace';
import { collectLimitError } from './structures/collect-limit';
import { collectTunnels, keepRegisters, registerOutputs, startRegisters, tunnelCollectors } from './structures/registers';

/** Loops yield to the event loop every this many iterations, so a tight loop never blocks Abort. */
export const YIELD_EVERY = 1000;

const yieldNow = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Runs one structure node. `ins` and the result are indexed like the node's inputs and outputs. */
export function runStructure(n: ExecNode, ins: unknown[], at: ExecFrame, call: Call, rt: Runtime): Promise<unknown[]> {
  switch (n.role) {
    case 'for':
      return runLoop(n, ins, at, call, rt, false);
    case 'while':
      return runLoop(n, ins, at, call, rt, true);
    case 'case':
      return runCase(n, ins, at, call, rt);
    case 'sequence':
      return runSequence(n, ins, call, rt);
    case 'event':
      return runEventStructure(n, ins, at, call, rt);
    default: {
      const ext = n.role === 'ext' ? structureKind(n.kind) : undefined;
      if (ext) return Promise.resolve(ext.run(n, ins, at, call, rt));
    }
      return Promise.reject(new RunFailure(call.prog.path, at.path, n.id, `${n.title} is not a structure.`));
  }
}

/** Values for a frame's `@in` that do not change between iterations or frames. */
function tunnelInputs(s: ExecStruct, frameIdx: number, ins: unknown[], size: number): unknown[] {
  const v = new Array(size);
  for (const t of s.inTunnels) {
    const fi = t.frameIn[frameIdx];
    if (fi >= 0) v[fi] = ins[t.outerIn];
  }
  return v;
}

async function runLoop(n: ExecNode, ins: unknown[], at: ExecFrame, call: Call, rt: Runtime, isWhile: boolean): Promise<unknown[]> {
  const s = n.struct!;
  const frame = s.frames[0];
  const signal = call.ctx.signal;   // the run's signal, or an async job's (which also ends with the run)

  let count = Infinity;
  if (!isWhile && s.countIn >= 0 && n.wired[s.countIn]) {
    const c = Math.trunc(Number(ins[s.countIn]));
    count = Number.isFinite(c) && c > 0 ? c : 0;
  }
  const lists = s.inTunnels.map((t) => (t.mode === 'index' ? (Array.isArray(ins[t.outerIn]) ? (ins[t.outerIn] as unknown[]) : []) : null));
  if (!isWhile) {
    for (const l of lists) if (l && l.length < count) count = l.length;
    if (count === Infinity) count = 0;
  }

  const sr = startRegisters(n, ins, at, call);   // uninitialized registers carry over (structures/registers.ts)
  releaseLeases(sr);   // a value from outside is never edited in place (structures/inplace.ts)
  const collect = tunnelCollectors(s);
  const last = s.outTunnels.map((t) => t.default);
  const base = tunnelInputs(s, 0, ins, frame.inPorts.length);
  const hasStop = s.stopOut >= 0;   // While loops, and For loops with a stop terminal
  const indexed = s.inTunnels.flatMap((t, k) => (lists[k] && t.frameIn[0] >= 0 ? [{ fi: t.frameIn[0], list: lists[k]!, d: t.elemDefault }] : []));

  for (let i = 0; isWhile || i < count; i++) {
    if (signal.aborted) throw abortError(signal);
    if (i % YIELD_EVERY === YIELD_EVERY - 1) {
      await yieldNow();
      if (signal.aborted) throw abortError(signal);
    }
    const inVals = base.slice();
    for (const x of indexed) inVals[x.fi] = i < x.list.length ? x.list[i] : x.d;
    for (let k = 0; k < s.shifts.length; k++) {
      const fi = s.shifts[k].frameIn;
      if (fi >= 0) inVals[fi] = sr[k];
    }
    if (s.iIn >= 0) inVals[s.iIn] = i;

    const o = await rt.runFrame(frame, inVals, call);

    for (let k = 0; k < s.shifts.length; k++) {
      const fo = s.shifts[k].frameOut;
      if (fo >= 0) sr[k] = o[fo];
    }
    collectTunnels(s, o, collect, last, () => collectLimitError(n, at, call));
    if (hasStop && (o[s.stopOut] === true) === s.stopWhen) break;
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

async function runCase(n: ExecNode, ins: unknown[], at: ExecFrame, call: Call, rt: Runtime): Promise<unknown[]> {
  const s = n.struct!;
  const sel = ins[s.selectIn];
  let k = s.matchers.findIndex((m) => m(sel));
  if (k < 0) k = s.defaultFrame;
  if (k < 0) throw new RunFailure(call.prog.path, at.path, n.id, `Case: no frame matches the value ${JSON.stringify(sel)}.`);
  const frame = s.frames[k];
  const o = await rt.runFrame(frame, tunnelInputs(s, k, ins, frame.inPorts.length), call);
  const outs = n.outDefaults.slice();
  for (const t of s.outTunnels) {
    const fo = t.frameOut[k];
    outs[t.outerOut] = fo >= 0 ? o[fo] : t.default;
  }
  return outs;
}

async function runSequence(n: ExecNode, ins: unknown[], call: Call, rt: Runtime): Promise<unknown[]> {
  const s = n.struct!;
  const vals = s.outTunnels.map((t) => t.default);
  for (let k = 0; k < s.frames.length; k++) {
    if (call.ctx.signal.aborted) throw abortError(call.ctx.signal);
    const frame = s.frames[k];
    const inVals = tunnelInputs(s, k, ins, frame.inPorts.length);
    s.outTunnels.forEach((t, j) => {
      const si = t.seqFrameIn[k];
      if (si >= 0) inVals[si] = vals[j];
    });
    const o = await rt.runFrame(frame, inVals, call);
    s.outTunnels.forEach((t, j) => {
      const fo = t.frameOut[k];
      if (fo >= 0) vals[j] = o[fo];
    });
  }
  const outs = n.outDefaults.slice();
  s.outTunnels.forEach((t, j) => {
    outs[t.outerOut] = vals[j];
  });
  return outs;
}
