// Subprogram calls. Each call gets fresh panel state from the child's saved values, then the wired inputs.
// Outputs are the child's indicator values when its diagram finishes. The call path is parentCallPath + '/' + nodeId.
//
// Reentrancy (ProgramDoc.reentrancy) decides which program instance a call runs in. An instance holds what the
// program remembers between calls: uninitialized shift registers, Feedback Nodes and the state of stateful nodes.
// - 'nonReentrant': one instance per program for the whole run, shared by every call site. Calls wait for each
//   other, so a functional global (an action engine) reads and writes its value one call at a time.
// - 'preallocated': one instance per call site (program and call path). Parallel call sites share nothing.
// - 'shared': a fresh instance for every call; nothing is remembered between calls.
// - absent (files saved before the setting existed): reentrant, one instance per call site, as 'preallocated'.
import { abortError } from './clock';
import { newInstanceMemory, type Call, type ExecNode, type ExecProgram, type InstanceMemory, type Runtime } from './exec';

export async function callSubprogram(n: ExecNode, ins: unknown[], call: Call, rt: Runtime): Promise<unknown[]> {
  if (n.invoke) return n.invoke(ins, call, rt);
  const child = rt.graph.programs.get(n.subPath!)!;
  const panel = new Map<string, unknown>();
  for (const item of child.doc.panel.items) panel.set(item.id, structuredClone(item.value));
  for (let k = 0; k < n.inputs.length; k++) {
    if (n.wired[k]) panel.set(n.inputs[k].id.slice('in:'.length), ins[k]);
  }
  const sub: Call = { prog: child, callPath: `${call.callPath}/${n.id}`, panel, ctx: rt.ctxFor(child) };
  await runSubprogram(child, sub, rt, n.subPath!);
  return n.outputs.map((p) => panel.get(p.id.slice('out:'.length)));
}

/** The instance memory key for a call of `child`, or null for a fresh instance ('shared'). */
export function instanceKey(child: ExecProgram, callPath: string, progKey: string = child.path): string | null {
  switch (child.doc.reentrancy) {
    case 'nonReentrant':
      return `${progKey}\0*`;
    case 'shared':
      return null;
    default:
      return `${progKey}\0${callPath}`;
  }
}

/**
 * Runs a prepared call of `child` in the instance its reentrancy picks. `progKey` is the compiled program's key
 * in the graph (a type-generic specialization has its own). Non-reentrant calls queue for the one instance.
 */
export async function runSubprogram(child: ExecProgram, sub: Call, rt: Runtime, progKey: string = child.path): Promise<void> {
  const key = instanceKey(child, sub.callPath, progKey);
  const mem: InstanceMemory = key !== null && rt.memory ? rt.memory(key) : newInstanceMemory();
  sub.inst = mem;
  if (child.doc.reentrancy !== 'nonReentrant') {
    await rt.runFrame(child.top, [], sub);
    return;
  }
  const prev = mem.tail ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => {
    release = resolve;
  });
  mem.tail = prev.then(() => mine);
  try {
    await waitTurn(prev, sub.ctx.signal);
    await rt.runFrame(child.top, [], sub);
  } finally {
    release();
  }
}

/** Waits for the previous call of a non-reentrant program, or for the run to end. */
function waitTurn(prev: Promise<void>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(abortError(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    void prev.then(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    });
  });
}
