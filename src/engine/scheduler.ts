// The dataflow scheduler. A node fires when every wired input holds a value; ready nodes start in compile order,
// and async nodes overlap so parallel branches run concurrently. Abort rejects every pending wait at once.
import type { ErrorValue } from '../shared/types/datatype';
import { abortError, realClock } from './clock';
import { runRandomSource } from './random';
import type { ExecGraph, RunHandle, RunIO, RunOptions, RunResult } from './contracts';
import { execGraph, newInstanceMemory, RunFailure, StopRun, type Call, type Consumer, type ExecFrame, type ExecNode,
  type ExecProgram, type InstanceMemory, type Runtime } from './exec';
import type { NodeContext } from './registry';
import { runStructure } from './structures';
import { callSubprogram } from './subprogram-call';
import { createPanelRuntime } from './panel/runtime';

export type { RunStatus, RunResult, RunEvent, RunIO, RunOptions, RunHandle } from './contracts';
export { RunFailure, StopRun } from './exec';

const NO_OUTPUTS: unknown[] = [];

function isThenable(v: unknown): v is PromiseLike<unknown> {
  return !!v && typeof (v as { then?: unknown }).then === 'function';
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** A min-heap of node indices. Node indices are the frame's stable topological order. */
class IndexHeap {
  private a: number[] = [];
  get size(): number {
    return this.a.length;
  }
  push(v: number): void {
    const a = this.a;
    a.push(v);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p] <= v) break;
      a[i] = a[p];
      i = p;
    }
    a[i] = v;
  }
  pop(): number {
    const a = this.a;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= a.length) break;
        const r = l + 1;
        const m = r < a.length && a[r] < a[l] ? r : l;
        if (a[m] >= last) break;
        a[i] = a[m];
        i = m;
      }
      a[i] = last;
    }
    return top;
  }
}

export function run(graph: ExecGraph, io: RunIO, runId: string, opts: RunOptions = {}): RunHandle {
  const g = execGraph(graph);
  const clock = opts.clock ?? realClock;
  const debug = opts.debug;
  const ac = new AbortController();
  const signal = ac.signal;
  const abortP = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(abortError(signal)), { once: true });
  });
  abortP.catch(() => {});
  const raceAbort = <T>(p: PromiseLike<T>): Promise<T> => Promise.race([p, abortP]);
  // An async job runs on its own signal (it also aborts with the run): nodes inside it race that one (I3).
  const jobAborts = new WeakMap<AbortSignal, Promise<never>>();
  const raceCall = <T>(p: PromiseLike<T>, s: AbortSignal): Promise<T> => {
    if (s === signal) return raceAbort(p);
    let a = jobAborts.get(s);
    if (!a) {
      a = new Promise<never>((_, reject) => {
        if (s.aborted) reject(abortError(s));
        else s.addEventListener('abort', () => reject(abortError(s)), { once: true });
      });
      a.catch(() => {});
      jobAborts.set(s, a);
    }
    return Promise.race([p, a]);
  };
  let userAbort = false;
  const t0 = clock.now();
  const random = runRandomSource(runId, opts.seed);
  const ctxs = new Map<string, NodeContext>();
  const memories = new Map<string, InstanceMemory>();   // program instances (subprogram-call.ts), kept for the run
  const memory = (key: string): InstanceMemory => {
    let m = memories.get(key);
    if (!m) memories.set(key, (m = newInstanceMemory()));
    return m;
  };
  const panels = createPanelRuntime(io);   // Panel references

  const ctxFor = (prog: ExecProgram): NodeContext => {
    let c = ctxs.get(prog.path);
    if (!c) {
      c = { signal, clock, sessions: io.sessions, ui: io.ui, log: (text) => io.emit({ t: 'log', text }), runId,
        programDir: prog.dir, runStartMs: t0, state: {}, random, runSignal: signal };
      ctxs.set(prog.path, c);
    }
    return c;
  };

  // Each node gets a context per call; its `state` belongs to the program instance the call runs in (one per
  // (program, callPath) unless the program's reentrancy says otherwise), kept for the whole run.
  const nodeCtx = (n: ExecNode, call: Call): NodeContext => {
    let m = call.nodeCtx;
    if (!m) call.nodeCtx = m = new Map();
    let c = m.get(n);
    if (!c) {
      const inst = (call.inst ??= memory(`${call.prog.path}\0${call.callPath}`));
      let state = inst.nodes.get(n);
      if (!state) inst.nodes.set(n, (state = {}));
      m.set(n, (c = { ...call.ctx, state, panel: panels.access(call) }));
    }
    return c;
  };

  const wireWanted = (program: string, path: string, wireId: string): boolean =>
    !!debug && (debug.highlightMs > 0 || (debug.probes.size > 0 && debug.probes.has(`${program}#${path}/${wireId}`)));

  // ---- One node ---------------------------------------------------------------------

  const outputsOf = (n: ExecNode, o: Record<string, unknown> | undefined): unknown[] => {
    const outs = new Array(n.outputs.length);
    for (let k = 0; k < n.outputs.length; k++) {
      const v = o ? o[n.outputs[k].id] : undefined;
      outs[k] = v === undefined ? n.outDefaults[k] : v;
    }
    return outs;
  };

  const thrown = (n: ExecNode, e: unknown, frame: ExecFrame, call: Call): unknown[] => {
    if (signal.aborted || call.ctx.signal.aborted || e instanceof StopRun || e instanceof RunFailure) throw e;
    if (n.errOut >= 0) {
      const outs = n.outDefaults.slice();
      const code = (e as { code?: unknown })?.code;
      // The message stays in the error cluster (Minor 1): an errOut wire used to carry only "Title (id)".
      outs[n.errOut] = { status: true, code: typeof code === 'number' ? code : 5000, source: `${n.title} (${n.id}): ${messageOf(e)}` } satisfies ErrorValue;
      return outs;
    }
    throw new RunFailure(call.prog.path, frame.path, n.id, messageOf(e));
  };

  const inputArray = (n: ExecNode, slots: unknown[]): unknown[] => {
    const a = new Array(n.inputs.length);
    for (let k = 0; k < a.length; k++) a[k] = n.wired[k] ? slots[n.slotBase + k] : n.defaults[k];
    return a;
  };

  const execPrim = (n: ExecNode, slots: unknown[], frame: ExecFrame, call: Call): unknown[] | Promise<unknown[]> => {
    const ins: Record<string, unknown> = {};
    for (let k = 0; k < n.inputs.length; k++) ins[n.inputs[k].id] = n.wired[k] ? slots[n.slotBase + k] : n.defaults[k];
    if (n.errIn >= 0) {
      const e = ins['errIn'] as ErrorValue | undefined;
      if (e && e.status === true) {
        const outs = n.outDefaults.slice();
        for (let k = 0; k < outs.length; k++) if (n.skipPass[k] >= 0) outs[k] = ins[n.inputs[n.skipPass[k]].id];
        if (n.errOut >= 0) outs[n.errOut] = e;
        return outs;
      }
    }
    let r: Record<string, unknown> | Promise<Record<string, unknown>>;
    try {
      r = n.def!.evaluate(ins, nodeCtx(n, call), n.config);
    } catch (e) {
      return thrown(n, e, frame, call);
    }
    if (isThenable(r)) return raceCall(r, call.ctx.signal).then((o) => outputsOf(n, o), (e) => thrown(n, e, frame, call));
    return outputsOf(n, r);
  };

  const exec = (n: ExecNode, slots: unknown[], frame: ExecFrame, call: Call): unknown[] | Promise<unknown[]> => {
    switch (n.role) {
      case 'prim':
        return execPrim(n, slots, frame, call);
      case 'const':
        return [n.value];
      case 'control': {
        const id = n.item!.id;
        if (call.panel) return [call.panel.get(id)];
        const v = io.readControl(call.prog.path, call.callPath, id);
        return [v === undefined ? n.item!.value : v];
      }
      case 'indicator': {
        if (n.wired[0]) {
          const v = slots[n.slotBase];
          const id = n.item!.id;
          if (call.panel) call.panel.set(id, v);
          io.writeIndicator(call.prog.path, call.callPath, id, v);
          io.emit({ t: 'indicator', program: call.prog.path, callPath: call.callPath, itemId: id, value: v });
        }
        return NO_OUTPUTS;
      }
      case 'sub':
        return callSubprogram(n, inputArray(n, slots), call, rt);
      case 'feedback': {
        // Inputs prev, i, init (compile.ts): the initializer on the first iteration of each loop run when wired.
        const ins = inputArray(n, slots);
        return [n.wired[2] && ins[1] === 0 ? ins[2] : ins[0]];
      }
      default:
        return runStructure(n, inputArray(n, slots), frame, call, rt);
    }
  };

  // ---- One frame ----------------------------------------------------------------------

  const runFrame = async (frame: ExecFrame, inVals: unknown[], call: Call): Promise<unknown[]> => {
    const nodes = frame.nodes;
    const program = call.prog.path;
    const slots = new Array(frame.nSlots);
    const pending = frame.pending.slice();
    const outVals = new Array(frame.outPorts.length);
    const heap = new IndexHeap();

    const deliver = (c: Consumer, v: unknown): void => {
      if (c.conv) v = c.conv(v);
      if (debug && wireWanted(program, frame.path, c.wireId)) {
        io.emit({ t: 'wire', program, path: frame.path, wireId: c.wireId, value: v });
      }
      if (c.node < 0) {
        outVals[c.slot] = v;
        return;
      }
      slots[c.slot] = v;
      if (--pending[c.node] === 0) heap.push(c.node);
    };

    const finish = (n: ExecNode, outs: unknown[]): void => {
      for (let k = 0; k < n.consumers.length; k++) {
        const cs = n.consumers[k];
        for (let j = 0; j < cs.length; j++) deliver(cs[j], outs[k]);
      }
      io.emit({ t: 'node', program, path: frame.path, nodeId: n.id, phase: 'done' });
      if (n.kind === 'prog.stop') throw new StopRun();
    };

    const fireDebug = async (n: ExecNode): Promise<void> => {
      await raceCall(debug!.beforeNode(program, frame.path, n.id, call.callPath), call.ctx.signal);
      io.emit({ t: 'node', program, path: frame.path, nodeId: n.id, phase: 'start' });
      const outs = await exec(n, slots, frame, call);
      // Highlight holds the outputs, so consumers start one step later even when parallel producers finish together.
      if (debug!.highlightMs > 0) await clock.sleep(debug!.highlightMs, signal);
      finish(n, outs);
      debug!.afterNode?.(program, frame.path, n.id, call.callPath);
    };

    const fire = (n: ExecNode): Promise<void> | undefined => {
      if (debug) return fireDebug(n);
      io.emit({ t: 'node', program, path: frame.path, nodeId: n.id, phase: 'start' });
      const outs = exec(n, slots, frame, call);
      if (isThenable(outs)) return (outs as Promise<unknown[]>).then((o) => finish(n, o));
      finish(n, outs as unknown[]);
      return undefined;
    };

    for (let k = 0; k < frame.inPorts.length; k++) {
      const cs = frame.inConsumers[k];
      for (let j = 0; j < cs.length; j++) deliver(cs[j], inVals[k]);
    }
    for (const s of frame.starts) heap.push(s);

    let inflight = 0;
    let failure: { e: unknown } | null = null;
    let wake: (() => void) | null = null;
    const onDone = () => {
      inflight--;
      if (wake) wake();
    };
    const onFail = (e: unknown) => {
      inflight--;
      failure ??= { e };
      if (wake) wake();
    };
    for (;;) {
      while (heap.size > 0) {
        if (call.ctx.signal.aborted) throw abortError(call.ctx.signal);   // the run's signal, or an async job's
        const p = fire(nodes[heap.pop()]);
        if (p) {
          inflight++;
          p.then(onDone, onFail);
        }
      }
      if (failure) throw (failure as { e: unknown }).e;
      if (inflight === 0) break;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
      wake = null;
      if (failure) throw (failure as { e: unknown }).e;
    }
    return outVals;
  };

  const rt: Runtime = { graph: g, signal, runFrame, ctxFor, memory };

  const result = (status: RunResult['status'], error?: RunResult['error']): RunResult =>
    (error ? { status, error, durationMs: clock.now() - t0 } : { status, durationMs: clock.now() - t0 });

  const done = (async (): Promise<RunResult> => {
    await Promise.resolve();   // let the caller hold the handle before the first node runs
    const prog = g.programs.get(g.root);
    try {
      if (!prog) throw new RunFailure(g.root, '', '', `The program ${g.root} is not in the compiled graph.`);
      await runFrame(prog.top, [], { prog, callPath: '', panel: null, ctx: ctxFor(prog), inst: memory(`${prog.path}\0`) });
      return result('ok');
    } catch (e) {
      if (userAbort) return result('aborted');
      if (e instanceof StopRun) return result('stopped');
      if (e instanceof RunFailure) return result('error', { program: e.program, path: e.path, nodeId: e.nodeId, message: e.message });
      if (signal.aborted) return result('aborted');
      return result('error', { program: g.root, path: '', nodeId: '', message: messageOf(e) });
    } finally {
      // Cancel anything still running in parallel branches (after an error or a stop).
      if (!signal.aborted) ac.abort(new DOMException('The run ended.', 'AbortError'));
    }
  })();

  return {
    done,
    abort: () => {
      if (signal.aborted) return;
      userAbort = true;
      ac.abort(new DOMException('The run was aborted.', 'AbortError'));
    },
  };
}
