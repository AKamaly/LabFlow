// Run-time side of dynamic dispatch: calls the chosen method program with the call's inputs by connector
// position (an override has the same connector types as the method it overrides, not the same item ids).
// Like a subprogram call: fresh panel state per call, outputs are the indicator values when it finishes.
import type { Call, ExecNode, ExecProgram, Runtime } from '../exec';
import { runSubprogram } from '../subprogram-call';

export async function callByPosition(prog: ExecProgram, n: ExecNode, ins: unknown[], call: Call, rt: Runtime): Promise<unknown[]> {
  const panel = new Map<string, unknown>();
  for (const item of prog.doc.panel.items) panel.set(item.id, structuredClone(item.value));
  const inIds = prog.doc.connector.inputs;
  for (let k = 0; k < n.inputs.length && k < inIds.length; k++) {
    if (n.wired[k]) panel.set(inIds[k], ins[k]);
  }
  const sub: Call = { prog, callPath: `${call.callPath}/${n.id}`, panel, ctx: rt.ctxFor(prog) };
  await runSubprogram(prog, sub, rt);
  return prog.doc.connector.outputs.map((id) => panel.get(id));
}
