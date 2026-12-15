// What the Context Help panel shows for a hovered node or wire. Pure, built from the renderer's node catalog.
import { portTypeLabel, type PortDef } from '../../engine/registry';
import type { NodeMeta } from '../catalog';
import { typeLabel, wireClass, type DataType, type WireClass } from '../types/datatype';

export interface ContextPort { label: string; type: string; optional: boolean }
export type ContextTarget =
  | { kind: 'node'; nodeKind: string; label?: string }
  | { kind: 'wire'; type: DataType | null; from?: string; to?: string };

export type ContextView =
  | { kind: 'node'; title: string; nodeKind: string; category: string; pack: string; doc: string; inputs: ContextPort[]; outputs: ContextPort[]; dynamic: boolean; aliases: string[] }
  | { kind: 'builtin'; title: string; nodeKind: string; doc: string }
  | { kind: 'wire'; typeText: string; wireClass: WireClass | 'unknown'; note: string; from?: string; to?: string }
  | { kind: 'unknown'; nodeKind: string };

const BUILTIN_DOCS: Record<string, { title: string; doc: string }> = {
  terminal: { title: 'Terminal', doc: 'The diagram end of a panel item. A control terminal gives its value to the diagram. An indicator terminal takes a value and shows it on the panel.' },
  const: { title: 'Constant', doc: 'A fixed value on the diagram. Double-click to edit it, and right-click to change its type.' },
  sub: { title: 'Subprogram', doc: 'Runs another program as a node. Its inputs and outputs are the controls and indicators listed in that program\'s connector. The program\'s reentrancy decides whether call sites share one instance (non-reentrant, calls wait their turn) or each have their own.' },
  'loop.for': { title: 'For Loop', doc: 'Runs its frame a set number of times. Wire the count, or step a list through an input tunnel. The node i inside gives the pass number from 0. Turn on the stop terminal to end it early. A shift register with nothing wired outside keeps its value from the last run of the loop.' },
  'loop.while': { title: 'While Loop', doc: 'Runs its frame until the stop condition is true. It always runs at least once. A shift register with nothing wired outside keeps its value from the last run of the loop.' },
  case: { title: 'Case', doc: 'Runs one frame chosen by the selector, which can be true and false, a whole number (lists like 7, 9 and ranges like 1..5), text (optionally ignoring case), an enum or an error (Error and No Error frames). One frame can be the default.' },
  sequence: { title: 'Sequence', doc: 'Runs its frames one after another, left to right, and passes values forward through tunnels.' },
};

function ports(list: PortDef[]): ContextPort[] {
  return list.map((p) => ({ label: p.label, type: portTypeLabel(p.type), optional: !!p.optional }));
}

export function contextForTarget(t: ContextTarget | null, catalog: { get(kind: string): NodeMeta | undefined }): ContextView | null {
  if (!t) return null;
  if (t.kind === 'wire') {
    if (!t.type) return { kind: 'wire', typeText: 'not decided yet', wireClass: 'unknown', note: 'This wire has no type yet, because its source is not connected to anything that decides it.', from: t.from, to: t.to };
    const cls = wireClass(t.type);
    const list = t.type.k === 'array';
    return {
      kind: 'wire', typeText: typeLabel(t.type), wireClass: cls,
      note: list ? 'A list draws thicker than a single value. Each element has the type shown.' : 'A single value of this type.',
      from: t.from, to: t.to,
    };
  }
  const meta = catalog.get(t.nodeKind);
  if (meta) {
    const dyn = meta.inputs === 'dynamic' || meta.outputs === 'dynamic';
    return {
      kind: 'node', title: t.label?.trim() ? t.label : meta.title, nodeKind: meta.kind, category: meta.category, pack: meta.pack, doc: meta.doc,
      inputs: ports(meta.inputs === 'dynamic' ? meta.defaultPorts.inputs : meta.inputs),
      outputs: ports(meta.outputs === 'dynamic' ? meta.defaultPorts.outputs : meta.outputs),
      dynamic: dyn, aliases: meta.aliases,
    };
  }
  const b = BUILTIN_DOCS[t.nodeKind];
  if (b) return { kind: 'builtin', title: b.title, nodeKind: t.nodeKind, doc: b.doc };
  return { kind: 'unknown', nodeKind: t.nodeKind };
}
