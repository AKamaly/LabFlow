import { useContext } from 'react';
import { BaseEdge, getSmoothStepPath, type EdgeProps } from '@xyflow/react';
import type { FlowEdge } from './to-flow';
import { WireStyleContext } from './wire-style';
import { WireDebug } from '../run/DebugGlyphs';

/** A typed wire: smooth-step path in its wire token colour; dashed --bad when broken; a dot when coerced. */
export function WireEdge(p: EdgeProps<FlowEdge>): JSX.Element {
  const data = p.data ?? { wireClass: 'other', depth: 0, broken: false, coerced: false, frame: '', wireId: p.id };
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX: p.sourceX, sourceY: p.sourceY, sourcePosition: p.sourcePosition,
    targetX: p.targetX, targetY: p.targetY, targetPosition: p.targetPosition, borderRadius: 4, offset: 12,
  });
  const look = useContext(WireStyleContext)(data);   // The Classic layout draws wires its own way
  const width = look.width;
  const stroke = data.broken ? 'var(--bad)' : look.stroke;
  return (
    <>
      <BaseEdge id={p.id} path={path} interactionWidth={12}
        className={`lf-wire wire-${data.wireClass}${p.selected ? ' selected' : ''}`}
        style={{ stroke, strokeWidth: p.selected ? width + 1.5 : width, strokeDasharray: data.broken ? '6 4' : undefined }} />
      {data.coerced && !data.broken ? <circle className="lf-coerce-dot" cx={p.targetX - 7} cy={p.targetY} r={2.5} /> : null}
      <WireDebug frame={data.frame} wireId={data.wireId} path={path} x={labelX} y={labelY} />
    </>
  );
}
