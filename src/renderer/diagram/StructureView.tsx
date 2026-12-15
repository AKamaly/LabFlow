// Structures on the diagram: a resizable group with tunnels, shift registers and frame controls.
import { useEffect, useState } from 'react';
import { Handle, NodeResizer, Position, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import { resolveFrame } from '../../shared/model/apply';
import type { DataType } from '../../shared/types/datatype';
import type { EditOp, FramePath, ProgramDoc } from '../../shared/model/types';
import { useDiagram, type MenuItem } from './context';
import { SIMPLE_TYPES } from './create';
import { freshId, innerFrame, isLoop, shiftsOf, tunnelsOf, type Tunnel } from './model';
import { handleId, type StructureData } from './to-flow';
import { EditEventsDialog, EventFrameHeader } from './EventFrameHeader';
import { debugNodeMenuItems, useNodeDebugClass } from '../run/DebugGlyphs';
import { t as tr } from '../i18n';
import { a11yNodeId, nodeName } from './a11y';

const ROW = 22;
const SQUARE = 10;

function structureNode(doc: ProgramDoc, frame: FramePath, id: string) {
  const n = resolveFrame(doc.diagram, frame).nodes.find((x) => x.id === id);
  if (!n) throw new Error(`No structure "${id}".`);
  return n;
}

/** Ops that remove a tunnel or shift register and every wire on it, inside and outside. */
export function removePortOps(doc: ProgramDoc, frame: FramePath, id: string, port: string, config: Record<string, unknown>): EditOp[] {
  const n = structureNode(doc, frame, id);
  const ops: EditOp[] = [];
  const outer = resolveFrame(doc.diagram, frame).wires
    .filter((w) => (w.to.node === id && w.to.port === port) || (w.from.node === id && w.from.port === port)).map((w) => w.id);
  if (outer.length) ops.push({ op: 'deleteItems', frame, ids: outer });
  for (const f of n.frames ?? []) {
    const inner = f.diagram.wires
      .filter((w) => (w.from.node === '@in' && w.from.port === port) || (w.to.node === '@out' && w.to.port === port)).map((w) => w.id);
    if (inner.length) ops.push({ op: 'deleteItems', frame: innerFrame(frame, id, f.id), ids: inner });
  }
  ops.push({ op: 'setNodeConfig', frame, id, config });
  return ops;
}

export function StructureView({ id, data, selected }: NodeProps<Node<StructureData, 'lfStructure'>>): JSX.Element {
  const ctx = useDiagram();
  const update = useUpdateNodeInternals();
  const loop = isLoop(data.kind);
  const handlesKey = `${data.tunnels.map((t) => t.id + t.dir + t.mode).join(',')}|${data.stopTerminal ? 'st' : ''}|${data.shifts.map((s) => s.id).join(',')}|${data.visibleFrame}|${(data.eventPorts ?? []).map((p) => p.id).join(',')}|${(data.pairs ?? []).map((p) => p.id + p.kind).join(',')}`;
  useEffect(() => update(id), [id, handlesKey, update]);

  const node = () => structureNode(ctx.doc(), data.frame, data.nodeId);
  const setConfig = (config: Record<string, unknown>, label: string) =>
    void ctx.apply([{ op: 'setNodeConfig', frame: data.frame, id: data.nodeId, config }], label);
  const ro = ctx.readOnly;
  const dbg = useNodeDebugClass(data.frame, data.nodeId);

  // ---- tunnels and shift registers ----
  const addTunnel = (dir: 'in' | 'out') => {
    const ts = tunnelsOf(node());
    const t: Tunnel = { id: freshId('t', ts.map((x) => x.id)), dir, mode: dir === 'out' && loop ? 'last' : 'value' };
    setConfig({ tunnels: [...ts, t] }, dir === 'in' ? 'Add tunnel in' : 'Add tunnel out');
  };
  const addShift = () => {
    const ss = shiftsOf(node());
    setConfig({ shifts: [...ss, { id: freshId('s', ss.map((x) => x.id)), type: { k: 'f64' } }] }, 'Add shift register');
  };
  // ---- In Place Element pairs (shell integration 3): index pairs from the border menu; field and attribute pairs,
  // which need a name, from the Inspector.
  const pairsOf = (): Record<string, unknown>[] => (Array.isArray(node().config['pairs']) ? node().config['pairs'] as Record<string, unknown>[] : []);
  const addIndexPair = () => {
    const ps = pairsOf();
    const ids = [...ps.map((p) => String(p['id'])), ...tunnelsOf(node()).map((t) => t.id)];
    setConfig({ pairs: [...ps, { id: freshId('p', ids), kind: 'index' }] }, 'Add index pair');
  };
  const pairMenu = (e: React.MouseEvent, pid: string) => {
    e.stopPropagation();
    ctx.openMenu(e, [{
      label: tr('structureView.removePair'), disabled: ro,
      onClick: () => {
        const rest = { pairs: pairsOf().filter((p) => p['id'] !== pid) };
        const ops = removePortOps(ctx.doc(), data.frame, data.nodeId, `pair:${pid}`, rest);
        const outer = resolveFrame(ctx.doc().diagram, data.frame).wires.filter((w) => w.to.node === data.nodeId && w.to.port === `index:${pid}`).map((w) => w.id);
        void ctx.apply(outer.length ? [{ op: 'deleteItems', frame: data.frame, ids: outer }, ...ops] : ops, 'Remove pair');
      },
    }]);
  };
  const borderMenu = (e: React.MouseEvent) =>
    ctx.openMenu(e, [
      ...(loop ? [{ label: tr('structureView.addShiftRegister'), onClick: addShift, disabled: ro }] : []),
      { label: tr('structureView.addTunnelIn'), onClick: () => addTunnel('in'), disabled: ro },
      { label: tr('structureView.addTunnelOut'), onClick: () => addTunnel('out'), disabled: ro },
      ...(data.kind === 'inplace' ? [{ label: tr('structureView.addIndexPair'), onClick: addIndexPair, disabled: ro }] : []),
      ...(data.kind === 'loop.for' ? [
        { label: '', separator: true },
        { label: tr('structureView.stopTerminal'), checked: !!data.stopTerminal, disabled: ro,
          onClick: () => (data.stopTerminal
            ? void ctx.apply(removePortOps(ctx.doc(), data.frame, data.nodeId, 'stop', { stopTerminal: false }), 'Remove stop terminal')
            : setConfig({ stopTerminal: true }, 'Add stop terminal')) },
      ] : []),
      ...(data.kind === 'loop.while' || data.stopTerminal ? [
        { label: '', separator: true },
        { label: tr('common.stopIfTrue'), checked: data.stopWhen === 'true', disabled: ro, onClick: () => setConfig({ stopWhen: 'true' }, 'Stop if true') },
        { label: tr('common.continueIfTrue'), checked: data.stopWhen === 'false', disabled: ro, onClick: () => setConfig({ stopWhen: 'false' }, 'Continue if true') },
      ] : []),
      ...debugNodeMenuItems(ctx.docId, data.frame, data.nodeId),
    ]);
  const tunnelMenu = (e: React.MouseEvent, t: Tunnel) => {
    e.stopPropagation();
    const ts = tunnelsOf(node());
    const patch = (p: Partial<Tunnel>, label: string) => setConfig({ tunnels: ts.map((x) => (x.id === t.id ? { ...x, ...p } : x)) }, label);
    const modes: Tunnel['mode'][] = t.dir === 'out' ? (loop ? ['value', 'index', 'last', 'conditional', 'concat'] : ['value']) : (loop ? ['value', 'index'] : ['value']);
    const setMode = (m: Tunnel['mode']) => (t.mode === 'conditional' && m !== 'conditional'
      // Leaving conditional: drop the condition wire inside with it.
      ? void ctx.apply(removePortOps(ctx.doc(), data.frame, data.nodeId, `cond:${t.id}`, { tunnels: ts.map((x) => (x.id === t.id ? { ...x, mode: m } : x)) }), `Tunnel mode ${m}`)
      : patch({ mode: m }, `Tunnel mode ${m}`));
    const items: MenuItem[] = modes.map((m) => ({ label: tr('structureView.mode', { m }), checked: t.mode === m, disabled: ro, onClick: () => setMode(m) }));
    if (t.dir === 'out') {
      items.push({ label: tr('structureView.useDefaultIfUnwired'), checked: !!t.useDefault, disabled: ro, onClick: () => patch({ useDefault: !t.useDefault }, 'Use default if unwired') });
    }
    items.push({ label: '', separator: true }, {
      label: tr('structureView.removeTunnel'), disabled: ro,
      onClick: () => {
        const rest = { tunnels: ts.filter((x) => x.id !== t.id) };
        const cond = t.mode === 'conditional' ? removePortOps(ctx.doc(), data.frame, data.nodeId, `cond:${t.id}`, rest).filter((o) => o.op !== 'setNodeConfig') : [];
        void ctx.apply([...cond, ...removePortOps(ctx.doc(), data.frame, data.nodeId, `tun:${t.id}`, rest)], 'Remove tunnel');
      },
    });
    ctx.openMenu(e, items);
  };
  const shiftMenu = (e: React.MouseEvent, sid: string, type: DataType) => {
    e.stopPropagation();
    const ss = shiftsOf(node());
    ctx.openMenu(e, [
      ...SIMPLE_TYPES.map((t) => ({
        label: tr('structureView.type', { label: t.label }), checked: JSON.stringify(t.type) === JSON.stringify(type), disabled: ro,
        onClick: () => setConfig({ shifts: ss.map((s) => (s.id === sid ? { ...s, type: t.type } : s)) }, 'Shift register type'),
      })),
      { label: '', separator: true },
      { label: tr('structureView.removeShiftRegister'), disabled: ro,
        onClick: () => void ctx.apply(removePortOps(ctx.doc(), data.frame, data.nodeId, `sr:${sid}`, { shifts: ss.filter((s) => s.id !== sid) }), 'Remove shift register') },
    ]);
  };

  // ---- frames (Case and Sequence) ----
  const idx = Math.max(0, data.frames.findIndex((f) => f.id === data.visibleFrame));
  const show = (i: number) => {
    const f = data.frames[(i + data.frames.length) % data.frames.length];
    if (f) ctx.setVisibleFrame(data.frame, data.nodeId, f.id);
  };
  const addFrame = (at: number, copy: boolean) => {
    const n = node();
    const frames = n.frames ?? [];
    const fid = freshId('f', frames.map((f) => f.id));
    const diagram = copy && frames[idx] ? structuredClone(frames[idx].diagram) : { nodes: [], wires: [], notes: [] };
    const extra = data.kind === 'case' ? { match: [] } : data.kind === 'event' ? { events: [] } : {};
    void ctx.apply([{ op: 'addFrame', frame: data.frame, node: data.nodeId, at, newFrame: { id: fid, ...extra, diagram } }],
      copy ? 'Duplicate frame' : 'Add frame').then((ok) => ok && ctx.setVisibleFrame(data.frame, data.nodeId, fid));
  };
  const frameMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    const cur = data.frames[idx];
    const items: MenuItem[] = [
      { label: tr('structureView.addFrameAfter'), disabled: ro, onClick: () => addFrame(idx + 1, false) },
      { label: tr('structureView.addFrameBefore'), disabled: ro, onClick: () => addFrame(idx, false) },
      { label: tr('structureView.duplicateFrame'), disabled: ro, onClick: () => addFrame(idx + 1, true) },
      { label: tr('structureView.deleteFrame'), disabled: ro || data.frames.length < 2,
        onClick: () => void ctx.apply([{ op: 'removeFrame', frame: data.frame, node: data.nodeId, frameId: cur.id }], 'Delete frame')
          .then((ok) => ok && show(idx === 0 ? 1 : idx - 1)) },
    ];
    if (data.kind === 'event') items.push({ label: tr('structureView.editEvents'), disabled: ro, onClick: () => setEditingEvents(true) });
    if (data.kind === 'case') {
      items.push({ label: tr('structureView.makeDefault'), checked: cur?.isDefault, disabled: ro, onClick: () => {
        const frames = node().frames ?? [];
        const ops: EditOp[] = frames.filter((f) => f.id === cur.id || f.isDefault).map((f) => ({
          op: 'setFrameMatch', frame: data.frame, node: data.nodeId, frameId: f.id, match: f.match ?? [], isDefault: f.id === cur.id,
        }));
        void ctx.apply(ops, 'Make default frame');
      } });
    }
    ctx.openMenu(e, items);
  };
  const [editingMatch, setEditingMatch] = useState<string | null>(null);
  const [editingEvents, setEditingEvents] = useState(false);
  const shownFrame = () => (node().frames ?? []).find((x) => x.id === data.visibleFrame) ?? (node().frames ?? [])[0];
  const commitMatch = () => {
    if (editingMatch === null) return;
    const f = (node().frames ?? []).find((x) => x.id === data.visibleFrame);
    if (f) {
      const match = editingMatch.split(',').map((s) => s.trim()).filter(Boolean);
      void ctx.apply([{ op: 'setFrameMatch', frame: data.frame, node: data.nodeId, frameId: f.id, match, isDefault: !!f.isDefault }], 'Edit case match');
    }
    setEditingMatch(null);
  };

  // ---- layout of border ports ----
  const top0 = data.kind === 'event' ? 22 + 16 * Math.max(1, data.frames[idx]?.rows?.length ?? 1) + 8
    : data.kind === 'case' || data.kind === 'sequence' ? 40 : 44;
  const ins = data.tunnels.filter((t) => t.dir === 'in');
  const outs = data.tunnels.filter((t) => t.dir === 'out');
  const shiftRow0 = Math.max(ins.length, outs.length);
  const rowY = (r: number) => top0 + r * ROW;

  const square = (side: 'left' | 'right', y: number, cls: string, label: string, title: string, onMenu: (e: React.MouseEvent) => void) => (
    <div className={`lf-border-port ${side} ${cls}`} style={{ top: y }} title={title} onContextMenu={onMenu}>{label}</div>
  );

  return (
    <div className={`lf-structure kind-${data.kind.replace('.', '-')} ${selected ? 'selected' : ''} ${data.errors.length ? 'has-error' : ''} ${dbg}`}
      title={data.errors.join('\n') || undefined}
      id={a11yNodeId(ctx.docId, id)} role="group" aria-roledescription={tr('a11y.structureRole')}
      aria-label={nodeName({ type: 'lfStructure', kind: data.kind, errors: data.errors,
        frameLabel: data.frames.length > 1 ? data.frames.find((f) => f.id === data.visibleFrame)?.label : undefined })}>
      <NodeResizer isVisible={selected && !ro} minWidth={160} minHeight={110} handleClassName="lf-resize-handle" lineClassName="lf-resize-line"
        onResizeEnd={(_e, p) => {
          const n = node();
          const ops: EditOp[] = [{ op: 'resizeNode', frame: data.frame, id: data.nodeId, w: Math.round(p.width / 8) * 8, h: Math.round(p.height / 8) * 8 }];
          if (p.x !== n.x || p.y !== n.y) ops.push({ op: 'moveNodes', frame: data.frame, moves: [{ id: data.nodeId, x: Math.round(p.x / 8) * 8, y: Math.round(p.y / 8) * 8 }] });
          void ctx.apply(ops, 'Resize structure');
        }} />
      {(['top', 'bottom', 'left', 'right'] as const).map((s) => (
        <div key={s} className={`lf-struct-drag lf-border ${s}`} onContextMenu={borderMenu} />
      ))}

      {data.kind === 'case' && data.frames.length > 0 ? (
        <div className="lf-case-header lf-struct-drag" onContextMenu={frameMenu}>
          <button className="nodrag" title={tr('common.previousFrame')} onClick={() => show(idx - 1)}>◀</button>
          {editingMatch !== null ? (
            <input className="nodrag lf-match-input" autoFocus value={editingMatch} onChange={(e) => setEditingMatch(e.target.value)}
              onBlur={commitMatch} onKeyDown={(e) => {
                if (e.key === 'Enter') commitMatch();
                if (e.key === 'Escape') setEditingMatch(null);
                e.stopPropagation();
              }} />
          ) : (
            <span className="lf-match nodrag" title={tr('structureView.doubleClickToEditThe')}
              onDoubleClick={() => !ro && setEditingMatch((data.frames[idx]?.label ?? '').replace(/ ?\(default\)$|^Default$|^\(no match\)$/g, ''))}>
              {data.frames[idx]?.label}
            </span>
          )}
          <button className="nodrag" title={tr('common.nextFrame')} onClick={() => show(idx + 1)}>▶</button>
          <button className="nodrag" title={tr('common.frameMenu')} onClick={frameMenu}>▾</button>
        </div>
      ) : null}

      {data.kind === 'event' && data.frames.length > 0 ? (
        <EventFrameHeader rows={data.frames[idx]?.rows ?? []} index={idx} count={data.frames.length} readOnly={ro}
          onPrev={() => show(idx - 1)} onNext={() => show(idx + 1)} onMenu={frameMenu} onEdit={() => setEditingEvents(true)} />
      ) : null}
      {data.kind === 'event' ? (
        <>
          <div className="lf-border-port left timeout" style={{ top: 2 }} title={tr('structureView.timeoutMs1WaitsForever')}>⧗</div>
          <Handle type="target" position={Position.Left} id={handleId('i', 'timeout')} className="lf-port wire-number" style={{ top: 9, left: -6 }} title={tr('structureView.timeoutMsInteger')} />
          {(data.eventPorts ?? []).map((p, k) => (
            <div key={`ev${p.id}`}>
              <div className={`lf-event-data wire-${p.wireClass}`} style={{ top: top0 + (ins.length + k) * ROW }} title={`${p.label}${p.typeLabel ? `: ${p.typeLabel}` : ''}`}>{p.label}</div>
              <Handle type="source" position={Position.Right} id={handleId('ii', p.id)} className={`lf-port lf-bport wire-${p.wireClass} inner`}
                style={{ top: top0 + (ins.length + k) * ROW + 7, left: 56, right: 'auto' }} title={`${p.label}${p.typeLabel ? `: ${p.typeLabel}` : ''}`} />
            </div>
          ))}
          {editingEvents ? (
            <EditEventsDialog items={ctx.doc().panel.items} events={shownFrame()?.events ?? []} isTimeout={!!shownFrame()?.isTimeout}
              onDone={(r) => {
                setEditingEvents(false);
                const f = shownFrame();
                if (r && f) {
                  void ctx.apply([{ op: 'setFrameEvents', frame: data.frame, node: data.nodeId, frameId: f.id, events: r.events, isTimeout: r.isTimeout }], 'Edit events');
                }
              }} />
          ) : null}
        </>
      ) : null}

      {data.kind === 'sequence' ? (
        <div className="lf-seq-tabs lf-struct-drag" onContextMenu={frameMenu}>
          {data.frames.map((f, i) => (
            <button key={f.id} className={`nodrag ${i === idx ? 'active' : ''}`} onClick={() => show(i)}>{f.label}</button>
          ))}
          <button className="nodrag" title={tr('common.frameMenu')} onClick={frameMenu}>▾</button>
        </div>
      ) : null}

      {data.kind === 'loop.for' ? (
        <>
          <div className="lf-pill count" title={tr('structureView.countInteger')}>N</div>
          <Handle type="target" position={Position.Left} id={handleId('i', 'count')} className="lf-port wire-number" style={{ top: 18 }} title={tr('structureView.countInteger')} />
        </>
      ) : null}
      {data.kind === 'case' ? (
        <>
          <div className="lf-border-port left select" style={{ top: 13 }} title={tr('structureView.selector')}>?</div>
          <Handle type="target" position={Position.Left} id={handleId('i', 'select')} className="lf-port wire-other" style={{ top: 18 }} title={tr('structureView.selector')} />
        </>
      ) : null}
      {loop ? (
        <>
          <div className="lf-pill iter" title={tr('structureView.iIterationCountFrom0')}>i</div>
          <Handle type="source" position={Position.Right} id={handleId('ii', 'i')} className="lf-port lf-bport wire-number inner"
            style={{ top: 'calc(100% - 20px)', left: 16, right: 'auto' }} title={tr('structureView.iInteger')} />
        </>
      ) : null}
      {data.kind.startsWith('disable.') && data.frames.length > 0 ? (
        <div className="lf-case-header lf-struct-drag" onContextMenu={frameMenu}>
          <button className="nodrag" title={tr('common.previousFrame')} onClick={() => show(idx - 1)}>◀</button>
          <span className="lf-match nodrag" title={tr('structureView.setTheConditionInThe')}>{data.frames[idx]?.label}</span>
          <button className="nodrag" title={tr('common.nextFrame')} onClick={() => show(idx + 1)}>▶</button>
        </div>
      ) : null}
      {data.kind === 'loop.timed' ? (
        <>
          {(['late', 'actualMs'] as const).map((p, k) => (
            <div key={p}>
              <div className={`lf-event-data wire-${p === 'late' ? 'bool' : 'number'}`} style={{ top: 4 + k * ROW }} title={p === 'late' ? tr('structureView.lateTrueWhenThisIteration') : tr('structureView.actualmsTimeSinceThePrevious')}>{p}</div>
              <Handle type="source" position={Position.Right} id={handleId('ii', p)} className={`lf-port lf-bport wire-${p === 'late' ? 'bool' : 'number'} inner`}
                style={{ top: 4 + k * ROW + 7, left: 56, right: 'auto' }} title={p} />
            </div>
          ))}
        </>
      ) : null}
      {data.kind === 'loop.while' || data.kind === 'loop.timed' || data.stopTerminal ? (
        <>
          <div className={`lf-pill stop ${data.stopWhen === 'false' ? 'continue' : ''}`}
            title={data.stopWhen === 'true' ? tr('structureView.stopsWhenThisIsTrue') : tr('structureView.continuesWhileThisIsTrue')}
            onContextMenu={borderMenu}>{data.stopWhen === 'true' ? '■' : '↻'}</div>
          <Handle type="target" position={Position.Left} id={handleId('io', 'stop')} className="lf-port lf-bport wire-bool inner"
            style={{ top: 'calc(100% - 20px)', left: 'auto', right: 16 }} title={tr('structureView.stopTrueFalse')} />
        </>
      ) : null}

      {(() => {
        // In Place Element pairs, below the tunnels: container in and out on the outer border, the element on the
        // inner border, and an index input one row lower for index pairs.
        let row = shiftRow0 + data.shifts.length;
        return (data.pairs ?? []).map((p) => {
          const y = rowY(row);
          const iy = rowY(row + 1);
          row += p.kind === 'index' ? 2 : 1;
          const glyph = p.kind === 'index' ? '[ ]' : p.kind === 'field' ? '.' : '@';
          const what = p.kind === 'index' ? tr('structureView.listElementByIndex') : p.kind === 'field' ? tr('structureView.recordField', { value: p.name ?? '' }) : tr('structureView.variantAttribute', { value: p.name ?? '' });
          return (
            <div key={`pr${p.id}`} data-testid={`inplace-pair-${p.id}`}>
              {square('left', y, `pair wire-${p.containerClass}`, glyph, tr('structureView.inPlaceTheContainerComes', { label: p.label, what }), (e) => pairMenu(e, p.id))}
              {square('right', y, `pair wire-${p.containerClass}`, glyph, tr('structureView.inPlaceTheEditedContainer', { label: p.label, what }), (e) => pairMenu(e, p.id))}
              <Handle type="target" position={Position.Left} id={handleId('i', `pair:${p.id}`)} className={`lf-port lf-bport wire-${p.containerClass}`}
                style={{ top: y + SQUARE / 2 }} title={tr('structureView.containerIn', { what })} onContextMenu={(e) => pairMenu(e, p.id)} />
              <Handle type="source" position={Position.Right} id={handleId('ii', `pair:${p.id}`)} className={`lf-port lf-bport wire-${p.elementClass} inner`}
                style={{ top: y + 2, left: -2, right: 'auto' }} title={tr('structureView.element', { what })} onContextMenu={(e) => pairMenu(e, p.id)} />
              <Handle type="target" position={Position.Left} id={handleId('io', `pair:${p.id}`)} className={`lf-port lf-bport wire-${p.elementClass} inner`}
                style={{ top: y + 2, left: 'auto', right: -2 }} title={tr('structureView.newElementUnwiredKeepsIt', { what })} onContextMenu={(e) => pairMenu(e, p.id)} />
              <Handle type="source" position={Position.Right} id={handleId('o', `pair:${p.id}`)} className={`lf-port lf-bport wire-${p.containerClass}`}
                style={{ top: y + SQUARE / 2 }} title={tr('structureView.containerOut', { what })} onContextMenu={(e) => pairMenu(e, p.id)} />
              {p.kind === 'index' ? (
                <>
                  {square('left', iy, 'pair-index wire-number', 'i', tr('structureView.indexOfTheElementInteger'), (e) => pairMenu(e, p.id))}
                  <Handle type="target" position={Position.Left} id={handleId('i', `index:${p.id}`)} className="lf-port lf-bport wire-number"
                    style={{ top: iy + SQUARE / 2 }} title={tr('structureView.indexInteger')} />
                </>
              ) : null}
            </div>
          );
        });
      })()}
      {ins.map((t, r) => (
        <div key={`ti${t.id}`}>
          {square('left', rowY(r), `tunnel wire-${t.wireClass} mode-${t.mode}`, t.mode === 'index' ? '[ ]' : '', tr('structureView.tunnelIn', { mode: t.mode }), (e) => tunnelMenu(e, t))}
          <Handle type="target" position={Position.Left} id={handleId('i', `tun:${t.id}`)} className={`lf-port lf-bport wire-${t.wireClass}`} style={{ top: rowY(r) + SQUARE / 2 }} onContextMenu={(e) => tunnelMenu(e, t)} />
          <Handle type="source" position={Position.Right} id={handleId('ii', `tun:${t.id}`)} className={`lf-port lf-bport wire-${t.wireClass} inner`}
            style={{ top: rowY(r) + 2, left: -2, right: 'auto' }} onContextMenu={(e) => tunnelMenu(e, t)} />
        </div>
      ))}
      {outs.map((t, r) => (
        <div key={`to${t.id}`}>
          {square('right', rowY(r), `tunnel wire-${t.wireClass} mode-${t.mode}`, t.mode === 'index' ? '[ ]' : t.mode === 'conditional' ? '[?]' : t.mode === 'concat' ? '[+]' : '', t.useDefault ? tr('structureView.tunnelOutDefault', { mode: t.mode }) : tr('structureView.tunnelOut', { mode: t.mode }), (e) => tunnelMenu(e, t))}
          {t.mode === 'conditional' && loop ? (
            <Handle type="target" position={Position.Left} id={handleId('io', `cond:${t.id}`)} className="lf-port lf-bport wire-bool inner"
              style={{ top: rowY(r) + 12, left: 'auto', right: -2 }} title={tr('structureView.tunnelCondition')} onContextMenu={(e) => tunnelMenu(e, t)} />
          ) : null}
          <Handle type="target" position={Position.Left} id={handleId('io', `tun:${t.id}`)} className={`lf-port lf-bport wire-${t.wireClass} inner`}
            style={{ top: rowY(r) + 2, left: 'auto', right: -2 }} onContextMenu={(e) => tunnelMenu(e, t)} />
          <Handle type="source" position={Position.Right} id={handleId('o', `tun:${t.id}`)} className={`lf-port lf-bport wire-${t.wireClass}`} style={{ top: rowY(r) + SQUARE / 2 }} onContextMenu={(e) => tunnelMenu(e, t)} />
        </div>
      ))}
      {data.shifts.map((s, k) => {
        const y = rowY(shiftRow0 + k);
        return (
          <div key={`sr${s.id}`}>
            {square('left', y, `shift wire-${s.wireClass}`, '▼', tr('structureView.shiftRegisterValueFromThe'), (e) => shiftMenu(e, s.id, s.type))}
            {square('right', y, `shift wire-${s.wireClass}`, '▲', tr('structureView.shiftRegisterValueForThe'), (e) => shiftMenu(e, s.id, s.type))}
            <Handle type="target" position={Position.Left} id={handleId('i', `sr:${s.id}`)} className={`lf-port lf-bport wire-${s.wireClass}`} style={{ top: y + SQUARE / 2 }} />
            <Handle type="source" position={Position.Right} id={handleId('ii', `sr:${s.id}`)} className={`lf-port lf-bport wire-${s.wireClass} inner`}
              style={{ top: y + 3, left: -2, right: 'auto' }} onContextMenu={(e) => shiftMenu(e, s.id, s.type)} />
            <Handle type="target" position={Position.Left} id={handleId('io', `sr:${s.id}`)} className={`lf-port lf-bport wire-${s.wireClass} inner`}
              style={{ top: y + 3, left: 'auto', right: -2 }} onContextMenu={(e) => shiftMenu(e, s.id, s.type)} />
            <Handle type="source" position={Position.Right} id={handleId('o', `sr:${s.id}`)} className={`lf-port lf-bport wire-${s.wireClass}`} style={{ top: y + SQUARE / 2 }} />
          </div>
        );
      })}
    </div>
  );
}
