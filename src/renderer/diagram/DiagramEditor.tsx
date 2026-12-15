// The diagram canvas on @xyflow/react. The mirror's doc is the only source of truth: every
// gesture becomes EditOps sent through window.lf.doc.apply, and the canvas re-renders from the patches.
import '@xyflow/react/dist/style.css';
import './diagram.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, BackgroundVariant, ReactFlow, ReactFlowProvider, applyEdgeChanges, applyNodeChanges, useNodesInitialized, useReactFlow,
  type Connection, type Edge, type EdgeChange, type FinalConnectionState, type NodeChange, type OnSelectionChangeParams,
} from '@xyflow/react';
import type { CompileError } from '../../engine/contracts';
import { isDataType, portTypeLabel, type PortType } from '../../engine/registry';
import { typeLabel, type DataType } from '../../shared/types/datatype';
import { applyOp, resolveFrame } from '../../shared/model/apply';
import type { DiagramNode, EditOp, FramePath, PortRef } from '../../shared/model/types';
import { useCatalog } from '../store/catalog';
import { applyOps, frameKey, useMirror } from '../store/mirror';
import { compileErrorsFor } from '../shell/compile';
import { connectOps, endpointFromFlow } from './connect-ops';
import { CLIP_MIME, copyItems, parseClip, pasteOps, type ClipPayload } from './clipboard';
import { ConstView } from './ConstView';
import { ContextMenu, type MenuState } from './ContextMenu';
import { DiagramContext, diagramBus, diagramEdit, diagramSelect, type DiagramCtx, type MenuItem } from './context';
import { cleanUpFrame } from './cleanup';
import { newConst, newStructure, STRUCTURE_TITLES } from './create';
import { accepts, inferTypes } from './infer';
import { flowId, freshId, isStructure, shiftsOf, splitFrame, STRUCTURE_KINDS } from './model';
import { reparentOps, type MoveTarget } from './reparent';
import { canCreate, createForPortOps, type CreateWhat, type PortSpot } from './port-create';
import { ENTRY_MIME } from '../palette/dnd';
import { entryById, pickEntry } from '../shell/pick';
import { NodeView } from './NodeView';
import { StructureView } from './StructureView';
import { TerminalView } from './TerminalView';
import { parseHandle, toFlow, type FlowEdge, type FlowNode } from './to-flow';
import { WireEdge } from './WireEdge';
import { debugNodeMenuItems, debugWireMenuItems } from '../run/DebugGlyphs';
import { useHelp } from '../help/store';
import { EXTRA_STRUCTURE_KINDS, EXTRA_STRUCTURE_TITLES, newExtraStructure } from './structure-extras';
import { deleteSelectionOps } from '../classic/delete';
import { diagramOwnsKeys } from '../shell/realms';
import { t as tr } from '../i18n';
import { joinPath } from '../shell/shell-ui';
import { motionMs } from '../theme/motion';
import { formatValue } from './ConstView';
import { a11yNodeId, nameDataOf, portName, selectionAnnouncement, shortName, wireName } from './a11y';
import { arrowDir, moveSelection, nearestAny, nearestInDirection, stepDelta, type Box, type Dir } from './keynav';
import { startWire, wireHint, wireKey, type KPort, type WireConnect, type WireEnv, type WireMode, type WireStep } from './keywire';

const nodeTypes = { lfNode: NodeView, lfTerminal: TerminalView, lfConst: ConstView, lfStructure: StructureView };
const edgeTypes = { lfWire: WireEdge };
const snap = (v: number) => Math.round(v / 8) * 8;
/** Shift+arrow moves the selection one grid step; a burst of presses is one undo step. */
const GRID = 8;
const NUDGE_IDLE_MS = 600;

let memoryClip: ClipPayload | null = null;

/** A port's name from a node's view data, for wire names (the handle id when the data has no label). */
function portLabelOf(n: FlowNode | undefined, handle: string | null | undefined): string {
  const h = parseHandle(handle);
  if (!h) return '';
  if (n?.type === 'lfNode') {
    const p = (h.side === 'o' ? n.data.outputs : n.data.inputs).find((x) => x.id === h.port);
    if (p) return portName(p);
  }
  if (n?.type === 'lfTerminal' || n?.type === 'lfConst') return portName({ label: tr('a11y.valuePort'), typeLabel: n.data.typeLabel });
  return h.port;
}

function edgeName(e: FlowEdge, byId: Map<string, FlowNode>): string {
  const a = byId.get(e.source), b = byId.get(e.target);
  const name = (n: FlowNode | undefined, id: string) => (n ? shortName(nameDataOf(n, formatValue)) : id);
  return wireName(name(a, e.source), portLabelOf(a, e.sourceHandle), name(b, e.target), portLabelOf(b, e.targetHandle));
}

function isEditable(el: Element | null): boolean {
  // By tag name, not instanceof: in a Classic window elements belong to another window's realm.
  return !!el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || (el as HTMLElement).isContentEditable);
}

function hasTextSelection(win: Window): boolean {
  const sel = win.getSelection?.();
  return !!sel && !sel.isCollapsed && sel.toString().length > 0;
}

/** Where a right-click on empty diagram landed, in screen and frame coordinates (snapped). */
export interface PaneMenuAt { clientX: number; clientY: number; frame: FramePath; x: number; y: number }

export interface DiagramEditorProps {
  docId: string;
  /** The Classic layout opens its node palette here instead of the frame menu. */
  onPaneMenu?(at: PaneMenuAt): void;
}

export function DiagramEditor({ docId, onPaneMenu }: DiagramEditorProps): JSX.Element {
  return (
    <ReactFlowProvider>
      <DiagramCanvas docId={docId} onPaneMenu={onPaneMenu} />
    </ReactFlowProvider>
  );
}

function DiagramCanvas({ docId, onPaneMenu }: DiagramEditorProps): JSX.Element {
  const doc = useMirror((s) => s.docs[docId]);
  const path = useMirror((s) => s.paths[docId] ?? null);
  const summary = useMirror((s) => s.compile[docId]);
  const allVisible = useMirror((s) => s.visibleFrames);
  const readOnly = useMirror((s) => !!s.running[docId]);
  const isActive = useMirror((s) => s.activeDoc === docId);
  const catalog = useCatalog((s) => s.catalog);
  const catalogVersion = useCatalog((s) => s.version);
  const rf = useReactFlow<FlowNode, FlowEdge>();
  const docRef = useRef(doc);
  docRef.current = doc;
  const [menu, setMenu] = useState<MenuState | null>(null);
  // The editor can live in a Classic window, so listeners go on its own document, not the opener's.
  const rootRef = useRef<HTMLDivElement>(null);
  // The canvas's live region (selection, wires made, keyboard steps).
  const [live, setLive] = useState({ text: '', n: 0 });
  const announce = useCallback((text: string) => setLive((l) => ({ text, n: l.n + 1 })), []);

  const visible = useMemo(() => {
    const prefix = `${docId}|`;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(allVisible)) if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v;
    return out;
  }, [allVisible, docId]);

  const { errors, coercions } = useMemo(() => {
    const r = compileErrorsFor(summary, docId, path, doc?.id);
    return { errors: r.errors as CompileError[], coercions: new Set(r.coercions) };
  }, [summary, docId, path, doc?.id]);

  const types = useMemo(
    () => (doc ? inferTypes(doc.diagram, catalog, doc.panel.items) : new Map()),
    // catalogVersion: dynamic ports arrived
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc?.diagram, doc?.panel.items, catalog, catalogVersion],
  );

  const flow = useMemo(
    () => (doc ? toFlow(doc.diagram, '', catalog, errors, coercions, { items: doc.panel.items, visibleFrames: visible, types })
      : { nodes: [], edges: [] }),
    [doc, catalog, errors, coercions, visible, types],
  );

  // Ask main for the ports of config-dependent nodes.
  useEffect(() => {
    if (!doc) return;
    const list: { kind: string; config: Record<string, unknown> }[] = [];
    const walk = (nodes: DiagramNode[]) => {
      for (const n of nodes) {
        if (!isStructure(n.kind) && !['terminal', 'const', 'sub'].includes(n.kind)) list.push({ kind: n.kind, config: n.config });
        for (const f of n.frames ?? []) walk(f.diagram.nodes);
      }
    };
    walk(doc.diagram.nodes);
    useCatalog.getState().ensurePorts(list);
  }, [doc, catalogVersion]);

  const [nodes, setNodes] = useState<FlowNode[]>(flow.nodes);
  const [edges, setEdges] = useState<FlowEdge[]>(flow.edges);
  const selectedRef = useRef(new Set<string>());
  useEffect(() => {
    const sel = selectedRef.current;
    setNodes(flow.nodes.map((n) => (sel.has(n.id) ? { ...n, selected: true } : n)));
    // Wires say where they go ("Wire from Numeric control, value to Add, b"), not xyflow's ids.
    const byId = new Map(flow.nodes.map((n) => [n.id, n]));
    setEdges(flow.edges.map((e) => ({ ...e, ...(sel.has(e.id) ? { selected: true } : {}), ariaLabel: edgeName(e, byId) })));
  }, [flow]);

  const apply = useCallback((ops: EditOp[], label: string) => applyOps(docId, ops, label), [docId]);

  // Shell integration (I1): a Quick Add or palette pick selects the node it placed.
  useEffect(() => diagramSelect.on((id, items) => {
    if (id !== docId) return;
    const ids = new Set(items.map((i) => flowId(i.frame, i.id)));
    selectedRef.current = ids;
    setNodes((ns) => ns.map((n) => (n.selected === ids.has(n.id) ? n : { ...n, selected: ids.has(n.id) })));
    setEdges((es) => es.map((e) => (e.selected ? { ...e, selected: false } : e)));
    useMirror.getState().select({ kind: 'diagram', docId, items: items.map((i) => ({ ...i, type: 'node' as const })) });
  }), [docId]);

  // I10: one selection. The canvas follows the mirror's selection (Find, the Errors list), and shows it.
  useEffect(() => useMirror.subscribe((st, prev) => {
    if (st.selection === prev.selection) return;
    const sel = st.selection;
    const items = sel.kind === 'diagram' && sel.docId === docId ? sel.items : [];
    const ids = new Set(items.map((i) => flowId(i.frame, i.id)));
    const cur = selectedRef.current;
    if (ids.size === cur.size && [...ids].every((id) => cur.has(id))) return;   // the canvas made this selection
    selectedRef.current = ids;
    setNodes((ns) => ns.map((n) => (!!n.selected === ids.has(n.id) ? n : { ...n, selected: ids.has(n.id) })));
    setEdges((es) => es.map((e) => (!!e.selected === ids.has(e.id) ? e : { ...e, selected: ids.has(e.id) })));
    const nodeIds = items.filter((i) => i.type === 'node').map((i) => ({ id: flowId(i.frame, i.id) }));
    // Frames on the way may have just switched (Find opens the Case frame that holds the hit): reveal after they draw.
    if (nodeIds.length) setTimeout(() => void rf.fitView({ nodes: nodeIds, padding: 0.5, maxZoom: Math.max(rf.getZoom(), 0.5), duration: motionMs(160) }), 60);
  }), [docId, rf]);

  // Fit once, after every node has been measured (the fitView prop can run before children measure).
  const initialized = useNodesInitialized();
  const fitted = useRef(false);
  useEffect(() => {
    if (!initialized || fitted.current) return;
    fitted.current = true;
    void rf.fitView({ padding: 0.12, maxZoom: 1 });
  }, [initialized, rf]);

  const openMenu = useCallback<DiagramCtx['openMenu']>((e, items) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, items });
  }, []);

  const ctx = useMemo<DiagramCtx>(() => ({
    docId,
    doc: () => docRef.current,
    readOnly,
    apply,
    openMenu,
    setVisibleFrame: (frame, nodeId, frameId) => useMirror.getState().setVisibleFrame(frameKey(docId, frame, nodeId), frameId),
  }), [docId, readOnly, apply, openMenu]);

  // ---- pointer: which frame is under the mouse, in that frame's coordinates ----
  // `exclude`: flow ids of structures (being dragged) that cannot be the answer, nor anything inside them.
  const locate = useCallback((clientX: number, clientY: number, exclude: string[] = []): { frame: FramePath; x: number; y: number; ox: number; oy: number } => {
    const p = rf.screenToFlowPosition({ x: clientX, y: clientY });
    let best: { frame: FramePath; x: number; y: number; ox: number; oy: number } = { frame: '', x: p.x, y: p.y, ox: 0, oy: 0 };
    for (const n of rf.getNodes()) {
      if (n.type !== 'lfStructure') continue;
      if (exclude.some((x) => n.id === x || n.id.startsWith(`${x}/`))) continue;
      const internal = rf.getInternalNode(n.id);
      if (!internal) continue;
      const abs = internal.internals.positionAbsolute;
      const w = internal.measured.width ?? n.width ?? 0;
      const h = internal.measured.height ?? n.height ?? 0;
      if (p.x >= abs.x && p.x <= abs.x + w && p.y >= abs.y && p.y <= abs.y + h && n.data.innerFrame) {
        best = { frame: n.data.innerFrame, x: p.x - abs.x, y: p.y - abs.y, ox: abs.x, oy: abs.y };
      }
    }
    return best;
  }, [rf]);

  const onMouseMove = (e: React.MouseEvent) => {
    const l = locate(e.clientX, e.clientY);
    useMirror.setState((s) => ({ ui: { ...s.ui, pointer: { docId, frame: l.frame, x: snap(l.x), y: snap(l.y) } } }));
  };

  // ---- node and edge changes ----
  const onNodesChange = useCallback((changes: NodeChange<FlowNode>[]) => {
    // Removal goes through onDelete (one op); the patch from main removes them from view.
    setNodes((ns) => applyNodeChanges(changes.filter((c) => c.type !== 'remove'), ns));
  }, []);
  const onEdgesChange = useCallback((changes: EdgeChange<FlowEdge>[]) => {
    setEdges((es) => applyEdgeChanges(changes.filter((c) => c.type !== 'remove'), es));
  }, []);

  // A drop moves the nodes within their frame, or, when the pointer is over another frame (into a loop, out of one),
  // really moves them there, wires and all (reparent.ts). The whole drop is one undo step.
  const onNodeDragStop = useCallback((e: MouseEvent | TouchEvent, _n: FlowNode, dragged: FlowNode[]) => {
    const doc = docRef.current;
    if (!doc) return;
    const pt = 'changedTouches' in e ? e.changedTouches[0] : e;
    if (!pt) return;
    // A structure's contents ride along with it; only the outermost dragged nodes move.
    const roots = dragged.filter((n) => !dragged.some((o) => o.id !== n.id && n.id.startsWith(`${o.id}/`)));
    const target = locate(pt.clientX, pt.clientY, roots.filter((n) => n.type === 'lfStructure').map((n) => n.id));
    const byFrame = new Map<FramePath, { id: string; x: number; y: number }[]>();
    const moving = new Map<FramePath, MoveTarget[]>();
    for (const n of roots) {
      const x = snap(n.position.x);
      const y = snap(n.position.y);
      if (n.data.frame !== target.frame) {
        const abs = rf.getInternalNode(n.id)?.internals.positionAbsolute ?? n.position;
        moving.set(n.data.frame, [...(moving.get(n.data.frame) ?? []), { id: n.data.nodeId, x: snap(abs.x - target.ox), y: snap(abs.y - target.oy) }]);
        continue;
      }
      const orig = resolveFrame(doc.diagram, n.data.frame).nodes.find((d) => d.id === n.data.nodeId);
      if (orig && orig.x === x && orig.y === y) continue;
      byFrame.set(n.data.frame, [...(byFrame.get(n.data.frame) ?? []), { id: n.data.nodeId, x, y }]);
    }
    const ops: EditOp[] = [...byFrame].map(([frame, moves]) => ({ op: 'moveNodes', frame, moves }));
    if (!moving.size) {
      if (ops.length) void apply(ops, ops.length === 1 && [...byFrame.values()][0].length === 1 ? 'Move node' : 'Move nodes');
      return;
    }
    let work = doc;
    let dropped = 0;
    const picked: { frame: FramePath; id: string }[] = [];
    try {
      work = ops.reduce(applyOp, doc);
      for (const [from, items] of moving) {
        const r = reparentOps(work, from, items, target.frame);
        if (!r) continue;
        for (const op of r.ops) work = applyOp(work, op);
        ops.push(...r.ops);
        dropped += r.dropped;
        for (const it of items) picked.push({ frame: target.frame, id: r.ids.get(it.id) ?? it.id });
      }
    } catch (err) {
      useMirror.getState().toast(err instanceof Error ? err.message : String(err), 'bad');
      return;
    }
    if (dropped) useMirror.getState().toast(tr('diagramEditor.wiresRemovedOnMove', { n: dropped }));
    if (!ops.length) return;
    void apply(ops, target.frame ? 'Move into structure' : 'Move out of structure').then((ok) => ok && picked.length && diagramSelect.emit(docId, picked));
  }, [apply, docId, locate, rf]);

  const deleteOps = useCallback((delNodes: FlowNode[], delEdges: Edge[]): EditOp[] => {
    const goneFrames = delNodes.filter((n) => n.type === 'lfStructure').map((n) => (n.data.frame ? `${n.data.frame}/${n.data.nodeId}/` : `${n.data.nodeId}/`));
    const inGone = (frame: FramePath) => goneFrames.some((g) => `${frame}/`.startsWith(g));
    const byFrame = new Map<FramePath, string[]>();
    const add = (frame: FramePath, id: string) => {
      if (inGone(frame)) return;
      byFrame.set(frame, [...new Set([...(byFrame.get(frame) ?? []), id])]);
    };
    for (const n of delNodes) if (n.type !== 'lfTerminal') add(n.data.frame, n.data.nodeId);
    for (const e of delEdges as FlowEdge[]) if (e.data) add(e.data.frame, e.data.wireId);
    // Deepest frames first, so a frame is never addressed after its structure is gone.
    return [...byFrame].sort((a, b) => b[0].length - a[0].length).map(([frame, ids]) => ({ op: 'deleteItems', frame, ids }));
  }, []);

  const onDelete = useCallback(({ nodes: dn, edges: de }: { nodes: FlowNode[]; edges: Edge[] }) => {
    if (readOnly) return;
    const ops = deleteOps(dn, de);
    if (dn.some((n) => n.type === 'lfTerminal')) {
      useMirror.getState().toast(tr('classicWindow.deleteATerminalByDeleting'));
    }
    if (ops.length) void apply(ops, 'Delete');
  }, [apply, deleteOps, readOnly]);

  // ---- wiring ----
  const endpointOf = useCallback((nodeId: string, handle: string | null | undefined): { frame: FramePath; ref: PortRef; flow: FlowNode } | null =>
    endpointFromFlow(rf.getNode(nodeId), handle), [rf]);

  const targetPortType = useCallback((t: { frame: FramePath; ref: PortRef; flow: FlowNode }): PortType | null => {
    const d = docRef.current;
    const port = t.ref.port;
    if (t.flow.type === 'lfStructure') {
      const s = resolveFrame(d.diagram, t.flow.data.frame).nodes.find((x) => x.id === t.flow.data.nodeId);
      if (!s) return null;
      if (port.startsWith('sr:')) return shiftsOf(s).find((x) => `sr:${x.id}` === port)?.type ?? null;
      if (port === 'count') return { numeric: true };
      if (port === 'stop' || port.startsWith('cond:')) return { k: 'bool' };
      return { any: true };
    }
    if (t.flow.type === 'lfTerminal') {
      const node = resolveFrame(d.diagram, t.frame).nodes.find((x) => x.id === t.ref.node);
      return d.panel.items.find((i) => i.id === node?.config['item'])?.type ?? null;
    }
    if (t.flow.type === 'lfConst') return null;
    const node = resolveFrame(d.diagram, t.frame).nodes.find((x) => x.id === t.ref.node);
    if (!node) return null;
    return catalog.ports(node.kind, node.config)?.inputs.find((p) => p.id === port)?.type ?? { any: true };
  }, [catalog]);

  /** Why a wire cannot go from `c.source` to `c.target`: a short message, '' for a silent no, or null when it can. */
  const connectionProblem = useCallback((c: Connection | Edge): string | null => {
    if (readOnly) return '';
    const from = endpointOf(c.source, c.sourceHandle);
    const to = endpointOf(c.target, c.targetHandle);
    if (!from || !to) return '';
    if (from.frame === to.frame && from.ref.node === to.ref.node && !from.ref.node.startsWith('@')) return tr('diagramEditor.cannotWireToItself');
    const t = types.get(from.frame)?.outs.get(`${from.ref.node}.${from.ref.port}`);
    const p = targetPortType(to);
    if (!t || !p) return null;
    const ok = isDataType(p) || 'any' in p || 'numeric' in p || 'arrayOf' in p ? accepts(p, t) : true;
    return ok ? null : tr('diagramEditor.cannotWireTypes', { from: typeLabel(t), to: isDataType(p) ? typeLabel(p) : portTypeLabel(p) });
  }, [endpointOf, targetPortType, types, readOnly]);

  const isValidConnection = useCallback((c: Connection | Edge): boolean => connectionProblem(c) === null, [connectionProblem]);

  // A wire dropped on a port that refuses it says why, instead of vanishing.
  const onConnectEnd = useCallback((_e: MouseEvent | TouchEvent, st: FinalConnectionState) => {
    if (st.isValid !== false || !st.fromHandle || !st.toHandle) return;
    const a = st.fromHandle;
    const b = st.toHandle;
    const [src, dst] = a.type === 'source' ? [a, b] : [b, a];
    const why = connectionProblem({ source: src.nodeId, sourceHandle: src.id ?? null, target: dst.nodeId, targetHandle: dst.id ?? null });
    if (why) useMirror.getState().toast(why, 'bad');
  }, [connectionProblem]);

  const onConnect = useCallback((c: Connection) => {
    const from = endpointOf(c.source, c.sourceHandle);
    const to = endpointOf(c.target, c.targetHandle);
    if (!from || !to) return;
    void apply(connectOps(docRef.current, { frame: from.frame, ref: from.ref }, { frame: to.frame, ref: to.ref }), 'Connect').then((ok) => {
      if (!ok) return;
      const port = (n: FlowNode, h: string | null) => (h && rootRef.current?.querySelector(`.react-flow__handle[data-nodeid="${CSS.escape(n.id)}"][data-handleid="${CSS.escape(h)}"]`)?.getAttribute('aria-label')) || h || '';
      announce(tr('keywire.made', { wire: wireName(shortName(nameDataOf(from.flow, formatValue)), port(from.flow, c.sourceHandle),
        shortName(nameDataOf(to.flow, formatValue)), port(to.flow, c.targetHandle)) }));
    });
  }, [apply, endpointOf, announce]);

  const onSelectionChange = useCallback(({ nodes: sn, edges: se }: OnSelectionChangeParams<FlowNode, FlowEdge>) => {
    selectedRef.current = new Set([...sn.map((n) => n.id), ...se.map((e) => e.id)]);
    const items = [
      ...sn.map((n) => ({ frame: n.data.frame, id: n.data.nodeId, type: 'node' as const })),
      ...se.filter((e) => e.data).map((e) => ({ frame: e.data!.frame, id: e.data!.wireId, type: 'wire' as const })),
    ];
    const cur = useMirror.getState().selection;
    if (!items.length && (cur.kind !== 'diagram' || cur.docId !== docId)) return;
    useMirror.getState().select(items.length ? { kind: 'diagram', docId, items } : { kind: 'none' });
  }, [docId]);

  // ---- placing nodes, copy and paste ----
  const addNodeAt = useCallback((frame: FramePath, make: (id: string) => DiagramNode, label: string) => {
    const id = freshId('n', resolveFrame(docRef.current.diagram, frame).nodes.map((n) => n.id));
    void apply([{ op: 'addNode', frame, node: make(id) }], label);
  }, [apply]);

  const selectedNodes = () => rf.getNodes().filter((n) => n.selected);

  const copySelection = (): ClipPayload | null => {
    const sel = selectedNodes();
    if (!sel.length) return null;
    const frame = sel[0].data.frame;
    return copyItems(resolveFrame(docRef.current.diagram, frame), sel.filter((n) => n.data.frame === frame).map((n) => n.data.nodeId));
  };

  const paste = useCallback((clip: ClipPayload, frame: FramePath, offset = 24, at?: { x: number; y: number }) => {
    if (readOnly || !clip.nodes.length) return;
    const { ops } = pasteOps(clip, frame, resolveFrame(docRef.current.diagram, frame), offset, at);
    void apply(ops, 'Paste');
  }, [apply, readOnly]);

  const pasteFrame = (): FramePath => {
    const p = useMirror.getState().ui.pointer;
    if (!p || p.docId !== docId) return '';
    try {
      resolveFrame(docRef.current.diagram, p.frame);
      return p.frame;
    } catch {
      return '';
    }
  };

  useEffect(() => {
    if (!isActive) return;
    const document = rootRef.current?.ownerDocument ?? globalThis.document;
    const window = document.defaultView ?? globalThis.window;
    const owns = () => diagramOwnsKeys(rootRef.current, document.activeElement, hasTextSelection(window));
    const onCopy = (e: ClipboardEvent) => {
      if (!owns()) return;
      const clip = copySelection();
      if (!clip || !clip.nodes.length) return;
      memoryClip = clip;
      e.clipboardData?.setData(CLIP_MIME, JSON.stringify(clip));
      e.clipboardData?.setData('text/plain', JSON.stringify(clip));
      e.preventDefault();
      if (e.type === 'cut' && !readOnly) {
        const sel = selectedNodes().filter((n) => n.data.frame === selectedNodes()[0].data.frame);
        void apply(deleteOps(sel, []), 'Cut');
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      if (!owns()) return;
      const clip = parseClip(e.clipboardData?.getData(CLIP_MIME)) ?? parseClip(e.clipboardData?.getData('text/plain')) ?? memoryClip;
      if (!clip) return;
      e.preventDefault();
      paste(clip, pasteFrame());
    };
    const off = diagramBus.on((ev) => {
      if (ev === 'zoomIn') void rf.zoomIn({ duration: motionMs(120) });
      if (ev === 'zoomOut') void rf.zoomOut({ duration: motionMs(120) });
      if (ev === 'zoomFit') void rf.fitView({ padding: 0.2, duration: motionMs(160), maxZoom: 1.5 });
      if (ev === 'selectAll') setNodes((ns) => ns.map((n) => ({ ...n, selected: n.data.frame === '' })));
      if (ev === 'duplicate') {
        const clip = copySelection();
        if (clip) paste(clip, selectedNodes()[0].data.frame);
      }
      if (ev === 'cleanUp') {
        // I15: lay out the top frame with the measured node sizes, as one undo step. Nested frames stay put.
        if (readOnly) {
          useMirror.getState().toast(tr('diagramEditor.stopTheRunToClean'));
          return;
        }
        const top = useMirror.getState().docs[docId]?.diagram;
        if (!top?.nodes.length) return;
        const sizes: Record<string, { w: number; h: number }> = {};
        for (const n of rf.getNodes()) {
          if (n.data.frame !== '') continue;
          sizes[n.data.nodeId] = { w: n.measured?.width ?? n.width ?? 120, h: n.measured?.height ?? n.height ?? 48 };
        }
        const moves = cleanUpFrame(top, sizes);
        if (!moves.length) return;
        void apply([{ op: 'moveNodes', frame: '', moves }], 'Clean up diagram').then(() =>
          setTimeout(() => void rf.fitView({ padding: 0.2, duration: motionMs(160), maxZoom: 1.5 }), 50));
      }
    });
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCopy);
    document.addEventListener('paste', onPaste);
    return () => {
      off();
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCopy);
      document.removeEventListener('paste', onPaste);
    };
  });

  const frameMenuItems = (frame: FramePath, x: number, y: number): MenuItem[] => [
    { label: tr('diagramEditor.addConstant'), disabled: readOnly, onClick: () => addNodeAt(frame, (id) => newConst(id, snap(x), snap(y)), 'Add constant') },
    { label: '', separator: true },
    ...STRUCTURE_KINDS.map((k) => ({
      label: tr('common.add', { value: STRUCTURE_TITLES[k] }), disabled: readOnly,
      onClick: () => addNodeAt(frame, (id) => newStructure(k, id, snap(x), snap(y)), `Add ${STRUCTURE_TITLES[k]}`),
    })),
    // timed loop, the two disable structures and in-place element.
    ...EXTRA_STRUCTURE_KINDS.map((k) => ({
      label: tr('common.add', { value: EXTRA_STRUCTURE_TITLES[k] }), disabled: readOnly,
      onClick: () => addNodeAt(frame, (id) => newExtraStructure(k, id, snap(x), snap(y)), `Add ${EXTRA_STRUCTURE_TITLES[k]}`),
    })),
    { label: '', separator: true },
    // Quick Add places where the menu was opened (inside a structure: in it), not where the mouse went to click the item.
    { label: tr('diagramEditor.quickAdd'), disabled: readOnly, onClick: () => {
      useMirror.setState((st) => ({ ui: { ...st.ui, pointer: { docId, frame, x: snap(x), y: snap(y) } } }));
      useMirror.getState().ui.openQuickAdd();
    } },
    { label: tr('diagramEditor.paste'), disabled: readOnly || !memoryClip, onClick: () => memoryClip && paste(memoryClip, frame, 0, { x: snap(x), y: snap(y) }) },
  ];

  const onPaneContextMenu = (e: React.MouseEvent | MouseEvent) => {
    const l = locate(e.clientX, e.clientY);
    useMirror.setState((s) => ({ ui: { ...s.ui, pointer: { docId, frame: l.frame, x: snap(l.x), y: snap(l.y) } } }));
    if (onPaneMenu) {
      e.preventDefault();
      onPaneMenu({ clientX: e.clientX, clientY: e.clientY, frame: l.frame, x: snap(l.x), y: snap(l.y) });
      return;
    }
    openMenu(e, frameMenuItems(l.frame, l.x, l.y));
  };

  // ---- Create Constant, Control or Indicator on a port ----
  const frameOrigin = (frame: FramePath): { x: number; y: number } => {
    const sp = splitFrame(frame);
    if (!sp) return { x: 0, y: 0 };
    return rf.getInternalNode(flowId(sp.parent, sp.node))?.internals.positionAbsolute ?? { x: 0, y: 0 };
  };

  const portSpot = (n: FlowNode, handleId: string, el: Element): PortSpot | null => {
    const h = parseHandle(handleId);
    if (!h || (n.type !== 'lfNode' && n.type !== 'lfStructure')) return null;
    const d = docRef.current;
    const inner = h.side === 'ii' || h.side === 'io';
    if (inner && n.type !== 'lfStructure') return null;
    const frame = n.type === 'lfStructure' && inner ? n.data.innerFrame : n.data.frame;
    const box = el.getBoundingClientRect();
    const p = rf.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
    const o = frameOrigin(frame);
    const dir: 'in' | 'out' = h.side === 'i' || h.side === 'io' ? 'in' : 'out';
    const ref: PortRef = h.side === 'ii' ? { node: '@in', port: h.port } : h.side === 'io' ? { node: '@out', port: h.port } : { node: n.data.nodeId, port: h.port };
    const ft = types.get(frame);
    let type: DataType | null = null;
    let label = '';
    let stop = false;
    if (dir === 'out') {
      type = ft?.outs.get(`${ref.node}.${ref.port}`) ?? null;
      if (n.type === 'lfNode') label = n.data.outputs.find((x) => x.id === h.port)?.label ?? '';
    } else {
      const wired = resolveFrame(d.diagram, frame).wires.find((w) => w.to.node === ref.node && w.to.port === ref.port);
      const wt = wired ? ft?.wires.get(wired.id) : undefined;
      let pt: PortType | null = null;
      if (n.type === 'lfStructure') {
        const st = resolveFrame(d.diagram, n.data.frame).nodes.find((x) => x.id === n.data.nodeId);
        stop = h.port === 'stop';
        if (stop) pt = { k: 'bool' };
        else if (h.port === 'count') pt = { k: 'i32' };
        else if (h.port.startsWith('sr:') && st) pt = shiftsOf(st).find((x) => `sr:${x.id}` === h.port)?.type ?? null;
        label = stop ? tr('diagramEditor.stopLabel') : h.port === 'count' ? tr('diagramEditor.countLabel') : '';
      } else {
        pt = targetPortType({ frame, ref, flow: n });
        label = n.data.inputs.find((x) => x.id === h.port)?.label ?? '';
      }
      const F64: DataType = { k: 'f64' };
      type = pt && isDataType(pt) ? pt as DataType : wt ?? (pt && accepts(pt, F64) ? F64 : null);
    }
    return { frame, ref, dir, type, label, at: { x: p.x - o.x, y: p.y - o.y }, ...(stop ? { stop } : {}) };
  };

  const createItems = (spot: PortSpot): MenuItem[] => {
    const item = (what: CreateWhat, label: string): MenuItem => ({
      label, disabled: readOnly || !canCreate(spot, what),
      onClick: () => {
        const r = createForPortOps(docRef.current, spot, what);
        if (r) void apply(r.ops, r.label).then((ok) => ok && diagramSelect.emit(docId, [r.node]));
      },
    });
    return spot.dir === 'in'
      ? [item('constant', tr('diagramEditor.createConstant')), item('control', tr('diagramEditor.createControl'))]
      : [item('indicator', tr('diagramEditor.createIndicator'))];
  };

  const nodeMenuItems = (n: FlowNode): MenuItem[] => [
    { label: tr('diagramEditor.duplicate'), disabled: readOnly || n.type === 'lfTerminal', onClick: () => {
      const clip = copyItems(resolveFrame(docRef.current.diagram, n.data.frame), [n.data.nodeId]);
      paste(clip, n.data.frame);
    } },
    { label: tr('diagramEditor.delete'), disabled: readOnly || n.type === 'lfTerminal', onClick: () => void apply(deleteOps([n], []), 'Delete') },
    ...debugNodeMenuItems(docId, n.data.frame, n.data.nodeId),
  ];

  const onNodeContextMenu = (e: React.MouseEvent, n: FlowNode) => {
    const handle = (e.target as Element | null)?.closest?.('.react-flow__handle');
    const hid = handle?.getAttribute('data-handleid');
    if (handle && hid) {
      const spot = portSpot(n, hid, handle);
      if (spot) {
        openMenu(e, n.type === 'lfNode' ? [...createItems(spot), { label: '', separator: true }, ...nodeMenuItems(n)] : createItems(spot));
        return;
      }
    }
    // Empty space inside a structure: the same menu as the empty canvas, adding inside that structure.
    if (n.type === 'lfStructure') {
      onPaneContextMenu(e);
      return;
    }
    if (n.type === 'lfConst') return; // it draws its own menu
    openMenu(e, nodeMenuItems(n));
  };

  const onEdgeContextMenu = (e: React.MouseEvent, edge: FlowEdge) => {
    if (edge.data) openMenu(e, debugWireMenuItems(docId, docRef.current, edge.data.frame, edge.data.wireId));
  };

  // ---- Keyboard navigation, nudging, wiring, renaming, and what the screen reader hears ----
  const [wireMode, setWireMode] = useState<WireMode | null>(null);
  const wireModeRef = useRef<WireMode | null>(null);
  wireModeRef.current = wireMode;
  const [rename, setRenameState] = useState<{ flow: string; value: string; x: number; y: number } | null>(null);
  const renameRef = useRef(rename);
  const setRename = (r: typeof rename) => {
    renameRef.current = r;
    setRenameState(r);
  };

  const nameOf = useCallback((flow: string): string => {
    const n = rf.getNode(flow);
    return n ? shortName(nameDataOf(n, formatValue)) : flow;
  }, [rf]);

  /** Every drawn node as a box in absolute flow coordinates. */
  const boxes = useCallback((): Box[] => rf.getNodes().map((n) => {
    const i = rf.getInternalNode(n.id);
    const abs = i?.internals.positionAbsolute ?? n.position;
    return { id: n.id, x: abs.x, y: abs.y, w: i?.measured.width ?? n.width ?? 48, h: i?.measured.height ?? n.height ?? 48 };
  }), [rf]);

  /** A node's ports as its view draws them (structures included), from the handles on the canvas. */
  const portsOf = useCallback((flow: string): KPort[] => {
    const root = rootRef.current;
    if (!root) return [];
    const handles = [...root.querySelectorAll<HTMLElement>(`.react-flow__handle[data-nodeid="${CSS.escape(flow)}"]`)];
    return handles.filter((h) => h.dataset['handleid']).map((h) => ({
      handle: h.dataset['handleid']!,
      dir: h.classList.contains('source') ? 'out' as const : 'in' as const,
      name: h.getAttribute('aria-label') || h.getAttribute('title') || h.dataset['handleid']!,
    }));
  }, []);

  const wireEnv = useMemo<WireEnv>(() => ({
    portsOf,
    nameOf,
    nearest: (node: string, dir: Dir | null, exclude: string) => {
      const all = boxes();
      const from = all.find((b) => b.id === node);
      if (!from) return null;
      const others = all.filter((b) => b.id !== exclude);
      return dir ? nearestInDirection(from, others, dir) : nearestAny(from, others);
    },
  }), [portsOf, nameOf, boxes]);

  // Where Quick Add puts the next node after a keyboard selection: to the right of the selected node.
  const kbdPointer = useRef<{ frame: FramePath; x: number; y: number } | null>(null);
  const setKeyboardPointer = (n: FlowNode | undefined) => {
    if (!n) {
      const p = useMirror.getState().ui.pointer;
      const k = kbdPointer.current;
      // Only a spot the keyboard chose is forgotten: with nothing selected, picks go to the next free slot.
      if (k && p && p.docId === docId && p.frame === k.frame && p.x === k.x && p.y === k.y) {
        useMirror.setState((st) => ({ ui: { ...st.ui, pointer: null } }));
      }
      kbdPointer.current = null;
      return;
    }
    const w = rf.getInternalNode(n.id)?.measured.width ?? n.width ?? 48;
    const at = { frame: n.data.frame, x: snap(n.position.x + w + 64), y: snap(n.position.y) };
    kbdPointer.current = at;
    useMirror.setState((st) => ({ ui: { ...st.ui, pointer: { docId, ...at } } }));
  };

  /** Shows a node: centres the view on it when it is outside. */
  const reveal = (flow: string) => {
    const root = rootRef.current;
    const b = boxes().find((x) => x.id === flow);
    if (!root || !b) return;
    const vp = rf.getViewport();
    const left = -vp.x / vp.zoom, top = -vp.y / vp.zoom;
    const w = root.clientWidth / vp.zoom, h = root.clientHeight / vp.zoom;
    if (b.x >= left && b.y >= top && b.x + b.w <= left + w && b.y + b.h <= top + h) return;
    void rf.setCenter(b.x + b.w / 2, b.y + b.h / 2, { zoom: vp.zoom, duration: motionMs(160) });
  };

  const selectFlow = (flow: string | null) => {
    const n = flow ? rf.getNode(flow) : undefined;
    if (!n) {
      selectedRef.current = new Set();
      setNodes((ns) => ns.map((x) => (x.selected ? { ...x, selected: false } : x)));
      setEdges((es) => es.map((x) => (x.selected ? { ...x, selected: false } : x)));
      const cur = useMirror.getState().selection;
      if (cur.kind === 'diagram' && cur.docId === docId) useMirror.getState().select({ kind: 'none' });
      setKeyboardPointer(undefined);
      return;
    }
    diagramSelect.emit(docId, [{ frame: n.data.frame, id: n.data.nodeId }]);
    reveal(n.id);
    setKeyboardPointer(n);
  };

  // Shift+arrows: the selection moves on screen at once, and the model gets one move when the burst ends.
  const nudgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitNudge = useCallback(() => {
    if (nudgeTimer.current) clearTimeout(nudgeTimer.current);
    nudgeTimer.current = null;
    const d = docRef.current;
    if (!d) return;
    const sel = rf.getNodes().filter((n) => n.selected);
    const roots = sel.filter((n) => !sel.some((o) => o.id !== n.id && n.id.startsWith(`${o.id}/`)));
    const byFrame = new Map<FramePath, { id: string; x: number; y: number }[]>();
    for (const n of roots) {
      let orig: DiagramNode | undefined;
      try {
        orig = resolveFrame(d.diagram, n.data.frame).nodes.find((x) => x.id === n.data.nodeId);
      } catch { continue; }
      const x = snap(n.position.x), y = snap(n.position.y);
      if (!orig || (orig.x === x && orig.y === y)) continue;
      byFrame.set(n.data.frame, [...(byFrame.get(n.data.frame) ?? []), { id: n.data.nodeId, x, y }]);
    }
    const ops: EditOp[] = [...byFrame].map(([frame, moves]) => ({ op: 'moveNodes', frame, moves }));
    if (ops.length) void apply(ops, ops.length === 1 && [...byFrame.values()][0].length === 1 ? 'Move node' : 'Move nodes');
  }, [apply, rf]);
  useEffect(() => () => {
    if (nudgeTimer.current) clearTimeout(nudgeTimer.current);
  }, []);
  const nudge = (dir: Dir) => {
    const sel = rf.getNodes().filter((n) => n.selected);
    const roots = new Set(sel.filter((n) => !sel.some((o) => o.id !== n.id && n.id.startsWith(`${o.id}/`))).map((n) => n.id));
    if (!roots.size) return;
    const { dx, dy } = stepDelta(dir, GRID);
    setNodes((ns) => ns.map((n) => (roots.has(n.id) ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } } : n)));
    if (nudgeTimer.current) clearTimeout(nudgeTimer.current);
    nudgeTimer.current = setTimeout(commitNudge, NUDGE_IDLE_MS);
  };

  /** Makes a wire the keyboard picked, through the same checks and ops as a mouse drag. True when it was made. */
  const keyboardConnect = async (c: WireConnect): Promise<boolean> => {
    const why = connectionProblem(c);
    if (why !== null) {
      const text = why || tr('keywire.cannotWire');
      useMirror.getState().toast(text, 'bad');
      announce(text);
      return false;
    }
    const from = endpointOf(c.source, c.sourceHandle);
    const to = endpointOf(c.target, c.targetHandle);
    if (!from || !to) return false;
    const ok = await apply(connectOps(docRef.current, { frame: from.frame, ref: from.ref }, { frame: to.frame, ref: to.ref }), 'Connect');
    if (ok) announce(tr('keywire.made', { wire: wireName(nameOf(c.source), portLabel(c.source, c.sourceHandle), nameOf(c.target), portLabel(c.target, c.targetHandle)) }));
    return ok;
  };

  const portLabel = (flow: string, handle: string): string => portsOf(flow).find((p) => p.handle === handle)?.name ?? handle;

  const runWireStep = (r: WireStep) => {
    setWireMode(r.mode);
    if (r.focus) {
      const n = rf.getNode(r.focus);
      if (n) {
        diagramSelect.emit(docId, [{ frame: n.data.frame, id: n.data.nodeId }]);
        reveal(n.id);
      }
    }
    if (r.say) announce(r.say);
    if (r.connect) {
      const back = r.mode && r.mode.step !== 'from' ? r.mode.from.node : undefined;
      void keyboardConnect(r.connect).then((ok) => {
        if (!ok) return;
        setWireMode(null);
        // Back on the node the wire started from, ready for the next one.
        const n = back ? rf.getNode(back) : undefined;
        if (n) diagramSelect.emit(docId, [{ frame: n.data.frame, id: n.data.nodeId }]);
      });
    }
  };

  const openSubprogram = (n: FlowNode) => {
    const d = docRef.current;
    const node = resolveFrame(d.diagram, n.data.frame).nodes.find((x) => x.id === n.data.nodeId);
    const rel = String(node?.config['path'] ?? '');
    if (!rel) return;
    const m = useMirror.getState();
    const mine = m.paths[docId];
    const base = mine ? mine.slice(0, mine.lastIndexOf('/')) : m.project ? m.project.path.slice(0, m.project.path.lastIndexOf('/')) : '';
    if (!base && !rel.startsWith('/')) {
      m.toast(tr('a11y.saveToOpenSubprogram'));
      return;
    }
    void window.lf.doc.open(joinPath(base, rel)).then((r) => !r.ok && m.toast(r.error, 'bad'));
  };

  const startRename = (n: FlowNode) => {
    const root = rootRef.current;
    const el = root?.querySelector(`.react-flow__node[data-id="${CSS.escape(n.id)}"]`);
    if (!root || !el) return;
    const rb = root.getBoundingClientRect(), nb = el.getBoundingClientRect();
    const value = n.type === 'lfTerminal' ? n.data.itemLabel : n.type === 'lfNode' ? n.data.label ?? '' : '';
    setRename({ flow: n.id, value, x: nb.left - rb.left, y: nb.bottom - rb.top + 4 });
  };

  const finishRename = (text: string | null) => {
    const r = renameRef.current;
    if (!r) return;   // Enter already finished it; this is the blur that follows
    setRename(null);
    rootRef.current?.focus({ preventScroll: true });
    const n = r ? rf.getNode(r.flow) : undefined;
    if (!r || !n || text === null || readOnly) return;
    const v = text.trim();
    if (n.type === 'lfTerminal') {
      const node = resolveFrame(docRef.current.diagram, n.data.frame).nodes.find((x) => x.id === n.data.nodeId);
      const item = String(node?.config['item'] ?? '');
      if (v && v !== n.data.itemLabel && item) void apply([{ op: 'updatePanelItem', id: item, patch: { label: v } }], 'Rename');
    } else if (n.type === 'lfNode' && v !== (n.data.label ?? '')) {
      void apply([{ op: 'setLabel', frame: n.data.frame, id: n.data.nodeId, label: v }], 'Rename node');
    }
  };

  // Wire mode shows its port on the canvas: the picked handle gets a ring, the target node a dashed outline.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !wireMode) return;
    const marked: Element[] = [];
    const mark = (el: Element | null | undefined, cls: string) => {
      if (!el) return;
      el.classList.add(cls);
      marked.push(el);
    };
    const handle = (flow: string, h: string) => root.querySelector(`.react-flow__handle[data-nodeid="${CSS.escape(flow)}"][data-handleid="${CSS.escape(h)}"]`);
    if (wireMode.step === 'from') mark(handle(wireMode.node, wireMode.ports[wireMode.index].handle), 'lf-port-kbd');
    else {
      mark(handle(wireMode.from.node, wireMode.from.port.handle), 'lf-port-kbd');
      mark(root.querySelector(`.react-flow__node[data-id="${CSS.escape(wireMode.node)}"]`), 'lf-wire-target');
      if (wireMode.step === 'to') mark(handle(wireMode.node, wireMode.ports[wireMode.index].handle), 'lf-port-kbd');
    }
    return () => {
      for (const el of marked) el.classList.remove('lf-port-kbd', 'lf-wire-target');
    };
  }, [wireMode, nodes]);

  // Wire mode ends when the run starts or the canvas loses its program.
  useEffect(() => {
    if (readOnly) setWireMode(null);
  }, [readOnly]);

  // The live region says what is selected (any source: clicks, the keyboard, Find, Quick Add), once its nodes draw.
  const selection = useMirror((s) => s.selection);
  const lastSelKey = useRef('');
  useEffect(() => {
    const mine = selection.kind === 'diagram' && selection.docId === docId;
    const items = mine ? selection.items : [];
    const key = items.map((i) => `${i.type}:${i.frame}/${i.id}`).join('|');
    if (key === lastSelKey.current) return;
    const nodeItems = items.filter((i) => i.type === 'node');
    const found = nodeItems.map((i) => nodes.find((n) => n.id === flowId(i.frame, i.id)));
    if (found.some((f) => !f)) return;   // not drawn yet: say it when it is
    const had = lastSelKey.current !== '';
    lastSelKey.current = key;
    if (wireModeRef.current) return;     // wire mode says its own steps
    if (!key && (!had || (selection.kind !== 'none' && !mine))) return;
    announce(selectionAnnouncement(found.map((n) => shortName(nameDataOf(n!, formatValue))), items.length - nodeItems.length));
  }, [selection, nodes, docId, announce]);

  const selectedFlowIds = nodes.filter((n) => n.selected).map((n) => n.id);

  // I1: keys reach this handler only from inside the canvas (it is on the canvas element, not the document).
  const onCanvasKeyDown = (e: React.KeyboardEvent) => {
    const root = rootRef.current;
    const win = root?.ownerDocument.defaultView;
    if (!diagramOwnsKeys(root, e.target as Element, !!win && hasTextSelection(win))) return;
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    if (wireMode) {
      if (!plain) return;
      const r = wireKey(wireMode, e.key, wireEnv);
      if (r.handled) {
        e.preventDefault();
        e.stopPropagation();
        runWireStep(r);
      }
      return;
    }
    const sel = rf.getNodes().filter((n) => n.selected);
    const one = sel.length === 1 ? sel[0] : undefined;
    const dir = arrowDir(e.key);
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      if (readOnly) return;
      const m = useMirror.getState();
      const msel = m.selection;
      if (msel.kind !== 'diagram' || msel.docId !== docId || !docRef.current) return;
      const r = deleteSelectionOps(docRef.current, msel.items);
      if (r.terminals) m.toast(tr('classicWindow.deleteATerminalByDeleting'));
      if (r.ops.length) void apply(r.ops, 'Delete').then((ok) => ok && m.select({ kind: 'none' }));
    } else if (e.key === 'a' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      setNodes((ns) => ns.map((n) => ({ ...n, selected: n.data.frame === '' })));
    } else if (dir && plain && e.shiftKey) {
      e.preventDefault();
      if (readOnly) announce(tr('pick.stopTheRunToEdit'));
      else nudge(dir);
    } else if (dir && plain) {
      e.preventDefault();
      const next = moveSelection(one?.id ?? sel[sel.length - 1]?.id ?? null, boxes(), dir);
      if (next) selectFlow(next);
      else if (!sel.length) announce(tr('a11y.emptyDiagram'));
      else announce(tr('keywire.nothingThatWay'));
    } else if (e.key === 'Escape' && plain) {
      if (!sel.length && !selectedRef.current.size) return;
      e.preventDefault();
      selectFlow(null);
    } else if (e.key === 'Enter' && plain && !e.shiftKey && one) {
      e.preventDefault();
      if (readOnly && one.type === 'lfConst') announce(tr('pick.stopTheRunToEdit'));
      else if (one.type === 'lfConst') diagramEdit.emit(docId, one.id);
      else if (one.type === 'lfNode' && one.data.kind === 'sub') openSubprogram(one);
    } else if (e.key === 'F2' && plain && one) {
      e.preventDefault();
      if (readOnly) announce(tr('pick.stopTheRunToEdit'));
      else if (one.type === 'lfNode' || one.type === 'lfTerminal') startRename(one);
      else announce(tr('a11y.noLabel', { node: nameOf(one.id) }));
    } else if ((e.key === 'w' || e.key === 'W') && plain && !e.shiftKey) {
      if (!one) {
        if (sel.length > 1) announce(tr('a11y.selectOneToWire'));
        return;
      }
      e.preventDefault();
      if (readOnly) {
        announce(tr('pick.stopTheRunToEdit'));
        return;
      }
      runWireStep(startWire(one.id, wireEnv));
    }
  };
  const onCanvasKeyUp = (e: React.KeyboardEvent) => {
    if (e.key === 'Shift' && nudgeTimer.current) commitNudge();
  };

  // A press on the empty canvas does not move focus (the pan handler cancels it), so the canvas takes focus itself.
  const onCanvasPointerDown = (e: React.PointerEvent) => {
    if (wireMode) setWireMode(null);   // The mouse takes over from keyboard wiring
    const root = rootRef.current;
    if (!root || isEditable(e.target as Element)) return;
    const active = root.ownerDocument.activeElement;
    if (!active || !root.contains(active)) root.focus({ preventScroll: true });
  };

  if (!doc) return <div className="lf-empty">{tr('panelSlot.thisProgramIsNotOpen')}</div>;

  return (
    <DiagramContext.Provider value={ctx}>
      <div
        ref={rootRef} dir="ltr" className={`lf-diagram ${readOnly ? 'read-only' : ''}`} onMouseMove={onMouseMove} data-testid="diagram"
        // One Tab stop; arrows move the selection inside, and the selected node is the active descendant.
        tabIndex={0} role="application" aria-roledescription={tr('a11y.diagramRole')} aria-label={tr('a11y.diagramLabel', { name: doc.name })}
        aria-describedby={`${a11yNodeId(docId, 'help')}`}
        aria-activedescendant={selectedFlowIds.length ? a11yNodeId(docId, selectedFlowIds[selectedFlowIds.length - 1]) : undefined}
        onKeyDown={onCanvasKeyDown} onKeyUp={onCanvasKeyUp} onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null) && nudgeTimer.current) commitNudge();
        }}
        onPointerDownCapture={onCanvasPointerDown}
        onDragOver={(e) => {
          if (!readOnly && e.dataTransfer.types.includes(ENTRY_MIME)) e.preventDefault();
        }}
        onDrop={(e) => {
          const id = e.dataTransfer.getData(ENTRY_MIME);
          const entry = id ? entryById(id, docId) : undefined;
          if (!entry || readOnly) return;
          e.preventDefault();
          const l = locate(e.clientX, e.clientY);
          void pickEntry(entry, { frame: l.frame, x: snap(l.x), y: snap(l.y) });
        }}
      >
        <ReactFlow<FlowNode, FlowEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeDragStop={onNodeDragStop}
          onConnect={onConnect}
          onConnectEnd={onConnectEnd}
          onDelete={onDelete}
          isValidConnection={isValidConnection}
          onSelectionChange={onSelectionChange}
          onPaneContextMenu={onPaneContextMenu}
          onNodeContextMenu={onNodeContextMenu}
          // I20: Context Help follows the pointer over nodes and wires.
          onNodeMouseEnter={(_e, n) => {
            const d = n.data as { kind?: string; title?: string; label?: string };
            if (d.kind) useHelp.getState().setHover({ kind: 'node', nodeKind: d.kind, ...(d.label || d.title ? { label: d.label ?? d.title } : {}) });
          }}
          onNodeMouseLeave={() => useHelp.getState().setHover(null)}
          onEdgeContextMenu={onEdgeContextMenu}
          nodesDraggable={!readOnly}
          nodesConnectable={!readOnly}
          // The canvas owns the keyboard (one Tab stop, localized announcements), not xyflow's per-node one.
          disableKeyboardA11y
          nodesFocusable={false}
          edgesFocusable={false}
          deleteKeyCode={null}
          snapToGrid
          snapGrid={[8, 8]}
          minZoom={0.25}
          maxZoom={4}
          fitView
          fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
          defaultEdgeOptions={{ type: 'lfWire' }}
          connectionLineStyle={{ stroke: 'var(--accent)', strokeWidth: 2 }}
        >
          <Background variant={BackgroundVariant.Lines} gap={24} />
        </ReactFlow>
        {menu ? <ContextMenu menu={menu} onClose={() => setMenu(null)} /> : null}
        <div id={a11yNodeId(docId, 'help')} className="lf-sr-only">{tr('a11y.diagramHelp')}</div>
        <div className="lf-sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="diagram-live">
          {live.text}{live.n % 2 ? '\u00a0' : ''}
        </div>
        {wireMode ? <div className="lf-wire-bar" data-testid="wire-bar" aria-hidden="true">{wireHint(wireMode, wireEnv)}</div> : null}
        {rename ? (
          <input
            className="lf-rename-input nodrag" data-testid="diagram-rename" autoFocus defaultValue={rename.value} aria-label={tr('a11y.renameLabel', { node: nameOf(rename.flow) })}
            style={{ left: rename.x, top: rename.y }} onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => finishRename(e.currentTarget.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') finishRename(e.currentTarget.value);
              if (e.key === 'Escape') finishRename(null);
            }}
          />
        ) : null}
      </div>
    </DiagramContext.Provider>
  );
}
