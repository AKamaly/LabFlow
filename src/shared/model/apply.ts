// applyOp: the one edit path. Every edit is an EditOp applied here.
import { produce, type Draft } from 'immer';
import { FRAME_IN, FRAME_OUT, type Diagram, type EditOp, type FramePath, type ProgramDoc } from './types';

export class OpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OpError';
  }
}

/** Pure: returns a new doc with the op applied. Throws OpError on unknown ids or frame paths. */
export function applyOp(doc: ProgramDoc, op: EditOp): ProgramDoc {
  return produce(doc, (draft) => applyOpDraft(draft, op));
}

/** Resolves a frame path ('' or 'n12/f0' or 'n12/f0/n3/f1') to its diagram. */
export function resolveFrame<D extends Diagram | Draft<Diagram>>(root: D, frame: FramePath): D {
  if (frame === '') return root;
  const parts = frame.split('/');
  if (parts.length % 2 !== 0) throw new OpError(`Unknown frame path "${frame}".`);
  let cur: Diagram = root as Diagram;
  for (let i = 0; i < parts.length; i += 2) {
    const n = cur.nodes.find((x) => x.id === parts[i]);
    const f = n?.frames?.find((x) => x.id === parts[i + 1]);
    if (!f) throw new OpError(`Unknown frame path "${frame}".`);
    cur = f.diagram;
  }
  return cur as D;
}

function findNode(d: Draft<Diagram>, id: string, frame: FramePath) {
  const n = d.nodes.find((x) => x.id === id);
  if (!n) throw new OpError(`No node "${id}" in ${frameName(frame)}.`);
  return n;
}

function frameName(frame: FramePath): string {
  return frame === '' ? 'the diagram' : `frame "${frame}"`;
}

function removeTerminalsOf(d: Draft<Diagram>, items: Set<string>): void {
  const gone = new Set(d.nodes.filter((n) => n.kind === 'terminal' && items.has(String(n.config['item']))).map((n) => n.id));
  if (gone.size) {
    d.nodes = d.nodes.filter((n) => !gone.has(n.id));
    d.wires = d.wires.filter((w) => !gone.has(w.from.node) && !gone.has(w.to.node));
  }
  for (const n of d.nodes) for (const f of n.frames ?? []) removeTerminalsOf(f.diagram, items);
}

/** Mutating form for callers that already hold an immer draft (the DocStore batches ops this way). */
export function applyOpDraft(doc: Draft<ProgramDoc>, op: EditOp): void {
  switch (op.op) {
    case 'addNode': {
      const d = resolveFrame(doc.diagram, op.frame);
      if (d.nodes.some((n) => n.id === op.node.id) || op.node.id === FRAME_IN || op.node.id === FRAME_OUT) {
        throw new OpError(`Node id "${op.node.id}" is already used in ${frameName(op.frame)}.`);
      }
      d.nodes.push(structuredClone(op.node));
      return;
    }
    case 'moveNodes': {
      const d = resolveFrame(doc.diagram, op.frame);
      for (const m of op.moves) {
        const n = findNode(d, m.id, op.frame);
        n.x = m.x;
        n.y = m.y;
      }
      return;
    }
    case 'resizeNode': {
      const n = findNode(resolveFrame(doc.diagram, op.frame), op.id, op.frame);
      n.w = op.w;
      n.h = op.h;
      return;
    }
    case 'deleteItems': {
      const d = resolveFrame(doc.diagram, op.frame);
      const ids = new Set(op.ids);
      for (const id of ids) {
        const known = d.nodes.some((n) => n.id === id) || d.wires.some((w) => w.id === id) || d.notes.some((n) => n.id === id);
        if (!known) throw new OpError(`Nothing with id "${id}" in ${frameName(op.frame)}.`);
      }
      d.nodes = d.nodes.filter((n) => !ids.has(n.id));
      d.notes = d.notes.filter((n) => !ids.has(n.id));
      d.wires = d.wires.filter((w) => !ids.has(w.id) && !ids.has(w.from.node) && !ids.has(w.to.node));
      return;
    }
    case 'connect': {
      const d = resolveFrame(doc.diagram, op.frame);
      const inFrame = op.frame !== '';
      const { from, to, id } = op.wire;
      const fromOk = d.nodes.some((n) => n.id === from.node) || (inFrame && from.node === FRAME_IN);
      const toOk = d.nodes.some((n) => n.id === to.node) || (inFrame && to.node === FRAME_OUT);
      if (!fromOk) throw new OpError(`No node "${from.node}" in ${frameName(op.frame)}.`);
      if (!toOk) throw new OpError(`No node "${to.node}" in ${frameName(op.frame)}.`);
      d.wires = d.wires.filter((w) => !(w.to.node === to.node && w.to.port === to.port));
      if (d.wires.some((w) => w.id === id)) throw new OpError(`Wire id "${id}" is already used in ${frameName(op.frame)}.`);
      d.wires.push(structuredClone(op.wire));
      return;
    }
    case 'setNodeConfig': {
      const n = findNode(resolveFrame(doc.diagram, op.frame), op.id, op.frame);
      for (const [k, v] of Object.entries(op.config)) {
        if (v === undefined) delete n.config[k];
        else n.config[k] = structuredClone(v);
      }
      return;
    }
    case 'setLabel': {
      findNode(resolveFrame(doc.diagram, op.frame), op.id, op.frame).label = op.label;
      return;
    }
    case 'addFrame': {
      const n = findNode(resolveFrame(doc.diagram, op.frame), op.node, op.frame);
      if (!n.frames) throw new OpError(`Node "${op.node}" is not a structure.`);
      if (op.at < 0 || op.at > n.frames.length) throw new OpError(`Frame position ${op.at} is out of range.`);
      if (n.frames.some((f) => f.id === op.newFrame.id)) throw new OpError(`Frame id "${op.newFrame.id}" is already used.`);
      n.frames.splice(op.at, 0, structuredClone(op.newFrame));
      return;
    }
    case 'removeFrame': {
      const n = findNode(resolveFrame(doc.diagram, op.frame), op.node, op.frame);
      const i = n.frames?.findIndex((f) => f.id === op.frameId) ?? -1;
      if (!n.frames || i < 0) throw new OpError(`No frame "${op.frameId}" in node "${op.node}".`);
      if (n.frames.length === 1) throw new OpError('A structure needs at least one frame.');
      n.frames.splice(i, 1);
      return;
    }
    case 'setFrameMatch': {
      const n = findNode(resolveFrame(doc.diagram, op.frame), op.node, op.frame);
      const f = n.frames?.find((x) => x.id === op.frameId);
      if (!f) throw new OpError(`No frame "${op.frameId}" in node "${op.node}".`);
      f.match = [...op.match];
      f.isDefault = op.isDefault;
      return;
    }
    case 'setFrameConfig': {
      const n = findNode(resolveFrame(doc.diagram, op.frame), op.node, op.frame);
      const f = n.frames?.find((x) => x.id === op.frameId);
      if (!f) throw new OpError(`No frame "${op.frameId}" in node "${op.node}".`);
      f.config = { ...f.config, ...structuredClone(op.config) };
      return;
    }
    case 'setFrameEvents': {
      const n = findNode(resolveFrame(doc.diagram, op.frame), op.node, op.frame);
      const f = n.frames?.find((x) => x.id === op.frameId);
      if (!f) throw new OpError(`No frame "${op.frameId}" in node "${op.node}".`);
      f.events = op.events.map((e) => ({ source: e.source, type: e.type }));
      if (op.isTimeout) f.isTimeout = true;
      else delete f.isTimeout;
      return;
    }
    case 'addPanelItem': {
      if (doc.panel.items.some((p) => p.id === op.item.id)) throw new OpError(`Panel item id "${op.item.id}" is already used.`);
      if (doc.diagram.nodes.some((n) => n.id === op.terminal.id)) {
        throw new OpError(`Node id "${op.terminal.id}" is already used in the diagram.`);
      }
      doc.panel.items.push(structuredClone(op.item));
      doc.diagram.nodes.push(structuredClone(op.terminal));
      return;
    }
    case 'updatePanelItem': {
      const p = doc.panel.items.find((x) => x.id === op.id);
      if (!p) throw new OpError(`No panel item "${op.id}".`);
      const patch = structuredClone(op.patch) as Record<string, unknown>;
      delete patch['id'];
      Object.assign(p, patch);
      return;
    }
    case 'deletePanelItems': {
      const ids = new Set(op.ids);
      for (const id of ids) if (!doc.panel.items.some((p) => p.id === id)) throw new OpError(`No panel item "${id}".`);
      doc.panel.items = doc.panel.items.filter((p) => !ids.has(p.id));
      doc.connector.inputs = doc.connector.inputs.filter((x) => !ids.has(x));
      doc.connector.outputs = doc.connector.outputs.filter((x) => !ids.has(x));
      removeTerminalsOf(doc.diagram, ids);
      return;
    }
    case 'setConnector': {
      for (const id of [...op.inputs, ...op.outputs]) {
        if (!doc.panel.items.some((p) => p.id === id)) throw new OpError(`No panel item "${id}".`);
      }
      doc.connector.inputs = [...op.inputs];
      doc.connector.outputs = [...op.outputs];
      return;
    }
    case 'setMeta': {
      if (op.name !== undefined) doc.name = op.name;
      if (op.description !== undefined) doc.description = op.description;
      if (op.icon !== undefined) doc.icon = { ...op.icon };
      if (op.panelResize !== undefined) {
        if (op.panelResize === 'none') delete doc.panel.resize;
        else doc.panel.resize = op.panelResize;
      }
      if (op.reentrancy !== undefined) doc.reentrancy = op.reentrancy;
      return;
    }
    case 'replaceDiagram': {
      if (op.frame === '') {
        doc.diagram = structuredClone(op.diagram);
        return;
      }
      const parts = op.frame.split('/');
      const parent = resolveFrame(doc.diagram, parts.slice(0, -2).join('/'));
      const n = parent.nodes.find((x) => x.id === parts[parts.length - 2]);
      const f = n?.frames?.find((x) => x.id === parts[parts.length - 1]);
      if (!f) throw new OpError(`Unknown frame path "${op.frame}".`);
      f.diagram = structuredClone(op.diagram);
      return;
    }
    default: {
      const never: never = op;
      throw new OpError(`Unknown edit "${(never as { op: string }).op}".`);
    }
  }
}
