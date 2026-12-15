// Debug drawing on the diagram: breakpoint rings, the running and paused markers, the Highlight Flow dot
// that travels along a wire, value bubbles, and numbered probe badges. Diagram views call these small hooks.
import './debug.css';
import { useLayoutEffect, useRef } from 'react';
import { EdgeLabelRenderer } from '@xyflow/react';
import type { FramePath, ProgramDoc } from '../../shared/model/types';
import { useDiagram, type MenuItem } from '../diagram/context';
import { useCatalog } from '../store/catalog';
import { useMirror } from '../store/mirror';
import { programOf, useDebug } from './debug-store';
import { HIGHLIGHT_MS, debugId, formatValue, nodeDebugClass, wireLabel } from './highlight';
import { t } from '../i18n';
import { useReducedMotion } from '../theme/motion';

function useProgram(): string {
  const { docId } = useDiagram();
  return useMirror((s) => s.paths[docId] ?? `untitled:${docId}`);
}

/** Extra classes for a node view: 'dbg-break', 'dbg-running', 'dbg-paused'. */
export function useNodeDebugClass(frame: FramePath, nodeId: string): string {
  const program = useProgram();
  return useDebug((s) => nodeDebugClass(s, program, frame, nodeId));
}

/** Drawn inside a WireEdge, after its path: the travelling dot, the value bubble and the probe badge. */
export function WireDebug({ frame, wireId, path, x, y }: { frame: FramePath; wireId: string; path: string; x: number; y: number }): JSX.Element | null {
  const program = useProgram();
  const id = debugId(program, frame, wireId);
  const sample = useDebug((s) => s.wires[id]);
  const probe = useDebug((s) => s.probes.find((p) => p.id === id)?.n);
  const flowing = useDebug((s) => s.highlight && s.engine !== 'idle');
  if (!sample && probe === undefined) return null;
  return (
    <>
      {sample && flowing ? <FlowDot key={sample.seq} path={path} x={x} y={y} /> : null}
      <EdgeLabelRenderer>
        <div className="lf-wire-debug nodrag nopan" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>
          {probe !== undefined ? <span className="lf-probe-badge" title={t('debugGlyphs.probe', { probe })}>{probe}</span> : null}
          {sample ? <span key={sample.seq} className="lf-value-bubble" title={formatValue(sample.value, 400)}>{formatValue(sample.value, 24)}</span> : null}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

/** One trip of the Highlight Flow dot along a wire. SMIL motion starts on mount (begin="indefinite" + beginElement),
 *  because a plain animateMotion runs on the document clock and would already be over when it is inserted. */
function FlowDot({ path, x, y }: { path: string; x: number; y: number }): JSX.Element {
  const motion = useRef<SVGAnimateMotionElement>(null);
  // With reduced motion, a still dot at the wire's middle marks the value that passed.
  const still = useReducedMotion();
  useLayoutEffect(() => {
    motion.current?.beginElement();
  }, []);
  if (still) return <circle className="lf-flow-dot still" r={5} cx={x} cy={y} />;
  return (
    <circle className="lf-flow-dot" r={5} style={{ animationDuration: `${HIGHLIGHT_MS}ms` }}>
      <animateMotion ref={motion} begin="indefinite" dur={`${HIGHLIGHT_MS}ms`} path={path} fill="freeze" />
    </circle>
  );
}

/** Context-menu items for a node: Set or Clear Breakpoint. */
export function debugNodeMenuItems(docId: string, frame: FramePath, nodeId: string): MenuItem[] {
  const program = programOf(docId);
  const on = useDebug.getState().breakpoints.includes(debugId(program, frame, nodeId));
  return [
    { label: '', separator: true },
    { label: on ? t('debugGlyphs.clearBreakpoint') : t('debugGlyphs.setBreakpoint'), onClick: () => useDebug.getState().toggleBreakpoint(program, frame, nodeId) },
  ];
}

/** Context-menu items for a wire: Probe or Remove Probe. Adding a probe shows the Probes dock. */
export function debugWireMenuItems(docId: string, doc: ProgramDoc, frame: FramePath, wireId: string): MenuItem[] {
  const program = programOf(docId);
  const on = useDebug.getState().probes.some((p) => p.id === debugId(program, frame, wireId));
  return [{
    label: on ? t('debugGlyphs.removeProbe') : t('common.probe'),
    onClick: () => {
      const catalog = useCatalog.getState().catalog;
      useDebug.getState().toggleProbe(program, frame, wireId, wireLabel(doc, frame, wireId, (k) => catalog.get(k)?.title));
      if (!on) useMirror.getState().showBottom('probes');
    },
  }];
}
