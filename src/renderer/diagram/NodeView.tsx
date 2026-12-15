import { useEffect } from 'react';
import { Handle, Position, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import { handleId, type LfNodeData } from './to-flow';
import { useNodeDebugClass } from '../run/DebugGlyphs';
import { t } from '../i18n';
import { a11yNodeId, nodeName, portName } from './a11y';
import { useDiagram } from './context';

export const NODE_BOX = 48;
const PORT_STEP = 12;

export function portTop(i: number, count: number, h: number): number {
  return Math.round((h / (count + 1)) * (i + 1));
}

function glyphText(g: string): string {
  return g.length <= 3 ? g : g.charAt(0).toUpperCase();
}

/** A primitive node: a 48x48 box with its glyph, a small title below, ports as 8x8 squares. */
export function NodeView({ id, data, selected }: NodeProps<Node<LfNodeData, 'lfNode'>>): JSX.Element {
  const update = useUpdateNodeInternals();
  const portsKey = [...data.inputs, ...data.outputs].map((p) => p.id).join(',');
  useEffect(() => update(id), [id, portsKey, update]);
  const h = Math.max(NODE_BOX, Math.max(data.inputs.length, data.outputs.length) * PORT_STEP + 8);
  const dbg = useNodeDebugClass(data.frame, data.nodeId);   // Breakpoint, running, paused
  const { docId } = useDiagram();
  const classes = ['lf-node', selected ? 'selected' : '', data.errors.length ? 'has-error' : '', data.unknown ? 'unknown' : '', dbg]
    .filter(Boolean).join(' ');
  return (
    <div className={classes} title={data.errors.length ? data.errors.join('\n') : data.unknown ? t('nodeView.unknownNodeKind', { kind: data.kind }) : data.title}
      id={a11yNodeId(docId, id)} role="group" aria-roledescription={t('a11y.nodeRole')}
      aria-label={nodeName({ type: 'lfNode', title: data.title, label: data.label, inputs: data.inputs, outputs: data.outputs, errors: data.errors })}>
      <div className="lf-node-box" style={{ height: h }}>
        <span className="lf-glyph">{glyphText(data.glyph)}</span>
      </div>
      <div className="lf-node-title">{data.label || data.title}</div>
      {data.inputs.map((p, i) => (
        <Handle key={`i${p.id}`} type="target" position={Position.Left} id={handleId('i', p.id)}
          className={`lf-port wire-${p.wireClass}`} style={{ top: portTop(i, data.inputs.length, h) }} title={`${p.label}: ${p.typeLabel}`}
          aria-label={t('a11y.inputPort', { port: portName(p) })} />
      ))}
      {data.outputs.map((p, i) => (
        <Handle key={`o${p.id}`} type="source" position={Position.Right} id={handleId('o', p.id)}
          className={`lf-port wire-${p.wireClass}`} style={{ top: portTop(i, data.outputs.length, h) }} title={`${p.label}: ${p.typeLabel}`}
          aria-label={t('a11y.outputPort', { port: portName(p) })} />
      ))}
    </div>
  );
}
