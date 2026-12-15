// Type-generic subprograms. A program with `generic: true` may mark connector items with
// `props.any === true`. Each call site compiles its own copy of the program with the wired types put on those
// controls; a marked indicator takes the type of the wire that feeds it inside. When the body does not
// typecheck with the wired types, the call site gets one error that names the inner node.
// The copy is keyed `<path><item=type;...>` in the graph, so each distinct set of types compiles once.
import type { DiagramNode, PanelItem, ProgramDoc, Wire } from '../../shared/model/types';
import { defaultValue, typeLabel, type DataType } from '../../shared/types/datatype';
import type { Consumer, ExecNode } from '../exec';
import { converter, same } from '../wire-convert';
import type { ResolvedPort } from '../registry';
import type { Built, StructCompileApi, WireTypes } from './api';

const VARIANT: DataType = { k: 'variant' };

export const isGenericItem = (item: PanelItem | undefined): boolean => item?.props?.['any'] === true;

export function compileGenericCall(api: StructCompileApi, en: ExecNode, dn: DiagramNode, inc: Map<string, Wire>, wt: WireTypes,
  unknownSrc: boolean, abs: string, doc: ProgramDoc): Built {
  if (!dn.label) en.title = doc.name;
  const title = en.title;
  const spec: ProgramDoc = structuredClone(doc);
  const items = new Map(spec.panel.items.map((i) => [i.id, i]));
  for (const id of [...doc.connector.inputs, ...doc.connector.outputs]) {
    if (!items.has(id)) {
      api.err('missing-terminal', `${title}: its connector names panel item "${id}", which does not exist.`, { nodeId: dn.id });
      return { node: en, ok: false };
    }
  }
  if (unknownSrc) return { node: en, ok: false };

  const sig: string[] = [];
  const used: string[] = [];
  for (const id of doc.connector.inputs) {
    const item = items.get(id)!;
    if (!isGenericItem(item)) continue;
    const t = wt.get(`in:${id}`);
    if (t) {
      item.type = t;
      item.value = defaultValue(t);
      used.push(`${item.label} as ${typeLabel(t)}`);
    }
    sig.push(`${id}=${JSON.stringify(item.type)}`);
  }
  const genOut = doc.connector.outputs.filter((id) => isGenericItem(items.get(id)));
  for (const id of genOut) items.get(id)!.type = VARIANT;   // accepts any wire; set to the wire's type below

  const key = `${abs}<${sig.join(';')}>`;
  const { prog, errors } = api.specialize(key, abs, spec);
  if (prog === 'busy') {
    api.err('recursive-subprogram', `${title}: this subprogram calls itself (${abs}). A program cannot call itself, `
      + 'directly or through other subprograms.', { nodeId: dn.id });
    return { node: en, ok: false };
  }
  if (errors.length) {
    const e = errors[0];
    const where = e.nodeId ? ` (node ${e.nodeId} in ${doc.name})` : ` (in ${doc.name})`;
    const more = errors.length > 1 ? ` ${errors.length - 1} more problem${errors.length > 2 ? 's' : ''} inside.` : '';
    const firstWire = doc.connector.inputs.map((id) => inc.get(`in:${id}`)).find(Boolean);
    api.err('type-mismatch', `${title}: with ${used.length ? used.join(', ') : 'these inputs'} it does not work: ${e.message}${where}.${more}`
      .replace(/\.\s*\(/, ' (').replace(/\.\.$/, '.'), { nodeId: dn.id, wireId: firstWire?.id });
    return { node: en, ok: false };
  }

  // A generic indicator takes the type of the wire that feeds its terminal (or keeps its declared type when unwired).
  for (const id of genOut) {
    const declared = doc.panel.items.find((i) => i.id === id)!.type;
    const terms = prog.top.nodes.filter((n) => n.role === 'indicator' && n.item?.id === id);
    let T: DataType = declared;
    const feeds: { from: DataType; consumers: Consumer[] }[] = [];
    for (const tn of terms) {
      const w = prog.doc.diagram.wires.find((x) => x.to.node === tn.id && x.to.port === 'value');
      const srcNode = w && prog.top.nodes.find((n) => n.id === w.from.node);
      const k = srcNode && w ? srcNode.outputs.findIndex((p) => p.id === w.from.port) : -1;
      if (srcNode && k >= 0) {
        T = srcNode.outputs[k].type;
        feeds.push({ from: T, consumers: srcNode.consumers[k].filter((c) => c.node === tn.idx) });
      }
    }
    const item = prog.items.get(id)!;
    item.type = T;
    for (const tn of terms) tn.inputs = tn.inputs.map((p) => ({ ...p, type: T }));
    // The terminal was compiled as a variant; its wire now delivers the value as it is (or widened to T).
    for (const f of feeds) {
      for (const c of f.consumers) {
        const conv = converter(f.from, T);
        if (conv === same) delete c.conv;
        else c.conv = conv;
      }
    }
  }

  const ports = (ids: string[], prefix: string, optional: boolean): ResolvedPort[] =>
    ids.map((id) => {
      const item = prog.items.get(id)!;
      return { id: `${prefix}${id}`, label: item.label, type: item.type, optional };
    });
  const inputs = ports(doc.connector.inputs, 'in:', true);
  const outputs = ports(doc.connector.outputs, 'out:', false);
  let ok = api.knownPorts(en, inc, new Set(inputs.map((p) => p.id)));
  ok = api.checkAssign(en, inputs, inc, wt) && ok;
  api.finish(en, inputs, outputs, inc);
  en.subPath = key;
  return { node: en, ok };
}
