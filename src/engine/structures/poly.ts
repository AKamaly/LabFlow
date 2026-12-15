// Polymorphic program calls (`poly`). config.path names a `.lfpoly` file; config.instance optionally names
// the instance the user picked on the node. Without a pick, the caller uses the first instance whose connector
// accepts every wired input exactly, else the first that accepts them with a safe widening.
// Ports are positional, so wires stay put when another instance is chosen: `in:<k>` is the k-th connector input
// of the instance and `out:<k>` its k-th output.
import { z } from 'zod';
import type { DiagramNode, Wire } from '../../shared/model/types';
import { isPolyDoc, type PolyDoc } from '../../shared/model/poly';
import { isAssignable, typeLabel } from '../../shared/types/datatype';
import { dirOf, resolvePath, type Call, type ExecFrame, type ExecNode, type ExecProgram, type Runtime } from '../exec';
import type { ResolvedPort } from '../registry';
import { runSubprogram } from '../subprogram-call';
import type { Built, StructCompileApi, StructureKindDef, WireTypes } from './api';

const polyConfig = z.object({ path: z.string().min(1), instance: z.string().optional() });

/** The instance list of a .lfpoly with absolute paths, or an error message. */
export function polyInstances(api: Pick<StructCompileApi, 'getFile'>, abs: string): { doc: PolyDoc; paths: string[] } | string {
  const raw = api.getFile(abs);
  if (raw === undefined) return `the polymorphic program ${abs} was not found.`;
  if (!isPolyDoc(raw)) return `${abs} is not a valid polymorphic program.`;
  return { doc: raw, paths: raw.instances.map((i) => resolvePath(dirOf(abs), i.path)) };
}

function connectorPorts(child: ExecProgram, side: 'inputs' | 'outputs'): ResolvedPort[] | string {
  const out: ResolvedPort[] = [];
  const ids = child.doc.connector[side];
  for (let k = 0; k < ids.length; k++) {
    const item = child.items.get(ids[k]);
    if (!item) return `its connector names panel item "${ids[k]}", which does not exist`;
    out.push({ id: `${side === 'inputs' ? 'in' : 'out'}:${k}`, label: item.label, type: item.type, optional: side === 'inputs' });
  }
  return out;
}

function compilePoly(api: StructCompileApi, dn: DiagramNode, inc: Map<string, Wire>, wt: WireTypes, unknownSrc: boolean): Built {
  const en = api.shell(dn, 'ext');
  const cfg = polyConfig.safeParse(dn.config ?? {});
  if (!cfg.success) {
    api.err('bad-config', `${en.title}: bad settings: ${cfg.error.issues[0].path.join('.')}: ${cfg.error.issues[0].message}`, { nodeId: dn.id });
    return { node: en, ok: false };
  }
  const abs = api.resolve(cfg.data.path);
  const found = polyInstances(api, abs);
  if (typeof found === 'string') {
    api.err('missing-subprogram', `${en.title}: ${found}`, { nodeId: dn.id });
    return { node: en, ok: false };
  }
  if (!dn.label) en.title = found.doc.name;
  const title = en.title;

  type Cand = { label: string; path: string; prog: ExecProgram; inputs: ResolvedPort[]; outputs: ResolvedPort[] };
  const cands: Cand[] = [];
  let broken = false;
  found.doc.instances.forEach((inst, i) => {
    const path = found.paths[i];
    const prog = api.compileProgram(path);
    if (prog === 'busy') {
      api.err('recursive-subprogram', `${title}: instance "${inst.label}" calls back into this program (${path}).`, { nodeId: dn.id });
      broken = true;
      return;
    }
    if (!prog) {
      api.err('missing-subprogram', `${title}: instance "${inst.label}" (${path}) was not found.`, { nodeId: dn.id });
      broken = true;
      return;
    }
    const inputs = connectorPorts(prog, 'inputs');
    const outputs = connectorPorts(prog, 'outputs');
    if (typeof inputs === 'string' || typeof outputs === 'string') {
      api.err('missing-terminal', `${title}: instance "${inst.label}": ${typeof inputs === 'string' ? inputs : outputs}.`, { nodeId: dn.id });
      broken = true;
      return;
    }
    cands.push({ label: inst.label, path, prog, inputs, outputs });
  });
  if (broken) return { node: en, ok: false };

  const fit = (c: Cand): 'exact' | 'coerce' | false => {
    let r: 'exact' | 'coerce' = 'exact';
    for (const [port, t] of wt) {
      const p = c.inputs.find((x) => x.id === port);
      if (!p || !t) return false;
      const a = isAssignable(t, p.type);
      if (a === false) return false;
      if (a === 'coerce') r = 'coerce';
    }
    return r;
  };

  let chosen: Cand | undefined;
  if (cfg.data.instance) {
    chosen = cands.find((c) => c.label === cfg.data.instance);
    if (!chosen) {
      api.err('bad-config', `${title}: there is no instance named "${cfg.data.instance}". It has ${cands.map((c) => `"${c.label}"`).join(', ')}.`,
        { nodeId: dn.id });
      return { node: en, ok: false };
    }
  } else if (unknownSrc) {
    return { node: en, ok: false };   // a broken wire in; reported at its source
  } else {
    chosen = cands.find((c) => fit(c) === 'exact') ?? cands.find((c) => fit(c) === 'coerce');
    if (!chosen) {
      const wired = [...wt].map(([port, t]) => `${port.slice(3)}: ${t ? typeLabel(t) : '?'}`).join(', ');
      api.err('type-mismatch', `${title}: no instance accepts these inputs (${wired}). Pick an instance on the node, or change the wires.`,
        { nodeId: dn.id, wireId: [...inc.values()][0]?.id });
      return { node: en, ok: false };
    }
  }

  let ok = api.knownPorts(en, inc, new Set(chosen.inputs.map((p) => p.id)));
  if (!unknownSrc) ok = api.checkAssign(en, chosen.inputs, inc, wt) && ok;
  api.finish(en, chosen.inputs, chosen.outputs, inc);
  en.subPath = chosen.path;
  en.config = { path: cfg.data.path, instance: chosen.label, picked: !!cfg.data.instance };
  return { node: en, ok: ok && !unknownSrc };
}

async function runPoly(n: ExecNode, ins: unknown[], _at: ExecFrame, call: Call, rt: Runtime): Promise<unknown[]> {
  const child = rt.graph.programs.get(n.subPath!)!;
  const panel = new Map<string, unknown>();
  for (const item of child.doc.panel.items) panel.set(item.id, structuredClone(item.value));
  const inIds = child.doc.connector.inputs;
  for (let k = 0; k < n.inputs.length; k++) if (n.wired[k]) panel.set(inIds[k], ins[k]);
  await runSubprogram(child, { prog: child, callPath: `${call.callPath}/${n.id}`, panel, ctx: rt.ctxFor(child) }, rt, n.subPath!);
  return child.doc.connector.outputs.map((id) => panel.get(id));
}

export const polyCall: StructureKindDef = {
  kind: 'poly',
  title: 'Polymorphic Program',
  doc: 'Calls one of several programs that do the same job for different types, listed in a .lfpoly file. The node '
    + 'picks the first program whose inputs take the wired types exactly (else the first that takes them by a safe '
    + 'widening, such as integer to number). Choose an instance on the node to fix the choice. Ports follow connector '
    + 'order, so the wires stay when the instance changes.',
  compile: compilePoly,
  run: runPoly,
};
