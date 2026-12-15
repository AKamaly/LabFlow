// Loop memory shared by the For, While and Timed loop runners.
// - Shift registers: an initialized one (a wire on its outer input) starts each loop run from that value. An
//   uninitialized one starts from the value it held when this loop last ended in the same program instance, or the
//   type default the first time. That is what makes a functional global (an action engine) work.
// - Feedback Nodes are registers with no outer ports (`fb:<node>`), so they always carry over.
// - Out tunnels: 'last', 'index', 'conditional' (only iterations whose condition is true) and 'concat' (inner lists
//   joined end to end).
import { newInstanceMemory, type Call, type ExecFrame, type ExecNode, type ExecStruct } from '../exec';
import { LIMITS } from '../limits';

function keyOf(at: ExecFrame, n: ExecNode, id: string): string {
  return `${at.path}\0${n.id}\0${id}`;
}

function valuesOf(call: Call): Map<string, unknown> {
  return (call.inst ??= newInstanceMemory()).values;
}

/** The values the registers start a loop run with. */
export function startRegisters(n: ExecNode, ins: unknown[], at: ExecFrame, call: Call): unknown[] {
  const s = n.struct!;
  let mem: Map<string, unknown> | undefined;
  return s.shifts.map((r) => {
    if (r.outerIn >= 0 && n.wired[r.outerIn]) return ins[r.outerIn];
    mem ??= valuesOf(call);
    const k = keyOf(at, n, r.id);
    return mem.has(k) ? mem.get(k) : r.default;
  });
}

/** Keeps the uninitialized registers' values for the next run of this loop in the same instance. */
export function keepRegisters(n: ExecNode, sr: unknown[], at: ExecFrame, call: Call): void {
  const s = n.struct!;
  let mem: Map<string, unknown> | undefined;
  s.shifts.forEach((r, k) => {
    if (r.outerIn >= 0 && n.wired[r.outerIn]) return;
    mem ??= valuesOf(call);
    mem.set(keyOf(at, n, r.id), sr[k]);
  });
}

/** Lists the out tunnels collect, or null for tunnels that keep only the last value. */
export function tunnelCollectors(s: ExecStruct): (unknown[] | null)[] {
  return s.outTunnels.map((t) => (t.mode === 'index' || t.mode === 'conditional' || t.mode === 'concat' ? ([] as unknown[]) : null));
}

/** Takes one iteration's frame outputs `o` into the out tunnels. */
export function collectTunnels(s: ExecStruct, o: unknown[], collect: (unknown[] | null)[], last: unknown[], full?: () => Error): void {
  const room = (c: unknown[], add: number): void => {
    if (full && c.length + add > LIMITS.list) throw full();   // An indexing tunnel stops at the list limit
  };
  for (let k = 0; k < s.outTunnels.length; k++) {
    const t = s.outTunnels[k];
    const fo = t.frameOut[0];
    if (fo < 0) continue;
    const c = collect[k];
    if (!c) {
      last[k] = o[fo];
    } else if (t.mode === 'conditional') {
      if (o[t.condOut ?? -1] === true) { room(c, 1); c.push(o[fo]); }
    } else if (t.mode === 'concat') {
      const v = o[fo];
      if (Array.isArray(v)) { room(c, v.length); for (const x of v) c.push(x); }
    } else {
      room(c, 1);
      c.push(o[fo]);
    }
  }
}

/** Writes the registers onto the loop's outer outputs (Feedback Nodes have none). */
export function registerOutputs(s: ExecStruct, sr: unknown[], outs: unknown[]): void {
  s.shifts.forEach((r, k) => {
    if (r.outerOut >= 0) outs[r.outerOut] = sr[k];
  });
}
