import { useEffect, useRef, useState } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { defaultValue, type DataType } from '../../shared/types/datatype';
import { numericKindOf, numericText, parseNumericText } from '../../shared/types/numeric';
import { useMirror } from '../store/mirror';
import { diagramEdit, useDiagram } from './context';
import { a11yNodeId, nodeName, portName } from './a11y';
import { SIMPLE_TYPES } from './create';
import { handleId, type ConstData } from './to-flow';
import { useNodeDebugClass } from '../run/DebugGlyphs';
import { t as tr } from '../i18n';

export function formatValue(type: DataType, v: unknown): string {
  if (type.k === 'string' || type.k === 'path') return String(v ?? '');
  if (type.k === 'bool') return v ? tr('constView.true') : tr('constView.false');
  if (numericKindOf(type)) return numericText(v ?? defaultValue(type));   // bigints and complex numbers have no JSON form
  return JSON.stringify(v ?? defaultValue(type));
}

/** Parses the edit box text into a value of `type`. Throws with a plain message when it does not fit. */
export function parseValue(type: DataType, text: string): unknown {
  const nk = numericKindOf(type);
  if (nk && nk !== 'f64' && nk !== 'i32' && nk !== 'u32') return parseNumericText(nk, text);
  switch (type.k) {
    case 'string':
    case 'path':
      return text;
    case 'f64':
    case 'i32':
    case 'u32':
    case 'time':
    case 'enum': {
      const n = Number(text.trim());
      if (text.trim() === '' || Number.isNaN(n)) throw new Error(`"${text}" is not a number.`);
      if (type.k !== 'f64' && !Number.isInteger(n)) throw new Error(`"${text}" is not a whole number.`);
      if (type.k === 'u32' && n < 0) throw new Error('An unsigned integer cannot be negative.');
      return n;
    }
    case 'bool':
      return /^(true|1|yes)$/i.test(text.trim());
    default:
      return JSON.parse(text);
  }
}

/** A constant: an inline-editable value box. Double-click edits; right-click changes the type. */
export function ConstView({ id, data, selected }: NodeProps<Node<ConstData, 'lfConst'>>): JSX.Element {
  const ctx = useDiagram();
  const [editing, setEditing] = useState<string | null>(null);
  const dbg = useNodeDebugClass(data.frame, data.nodeId);
  const set = (config: Record<string, unknown>, label: string) =>
    void ctx.apply([{ op: 'setNodeConfig', frame: data.frame, id: data.nodeId, config }], label);
  const commit = () => {
    if (editing === null) return;
    try {
      set({ value: parseValue(data.type, editing) }, 'Edit constant');
    } catch (e) {
      useMirror.getState().toast((e as Error).message, 'bad');
    }
    setEditing(null);
  };
  const cancelled = useRef(false);
  const fromKeyboard = useRef(false);
  const onDouble = () => {
    if (ctx.readOnly) return;
    if (data.type.k === 'bool') {
      fromKeyboard.current = false;   // toggled in place: no box, focus stays on the canvas
      set({ value: !data.value }, 'Edit constant');
    } else {
      cancelled.current = false;
      setEditing(formatValue(data.type, data.value));
    }
  };
  // Enter on the selected constant edits it; leaving the box hands focus back to the canvas.
  const onDoubleRef = useRef(onDouble);
  onDoubleRef.current = onDouble;
  useEffect(() => diagramEdit.on((doc, flow) => {
    if (doc !== ctx.docId || flow !== id) return;
    fromKeyboard.current = true;
    onDoubleRef.current();
  }), [ctx.docId, id]);
  // The edit box takes focus when it opens (autoFocus alone did not when Enter on the canvas opened it).
  const box = useRef<HTMLInputElement>(null);
  const open = editing !== null;
  useEffect(() => {
    if (!open) return;
    const take = () => {
      box.current?.focus();
      box.current?.select();
    };
    take();
    // Opened by Enter on the canvas, focus() in this task did not take (seen in the e2e); try again on the next task.
    const later = setTimeout(() => box.current && box.current.ownerDocument.activeElement !== box.current && take(), 0);
    return () => clearTimeout(later);
  }, [open]);
  const refocus = (el: HTMLElement) => {
    if (!fromKeyboard.current) return;
    fromKeyboard.current = false;
    (el.closest('.lf-diagram') as HTMLElement | null)?.focus({ preventScroll: true });
  };
  const onMenu = (e: React.MouseEvent) =>
    ctx.openMenu(e, SIMPLE_TYPES.map((t) => ({
      label: t.label,
      checked: JSON.stringify(t.type) === JSON.stringify(data.type),
      disabled: ctx.readOnly,
      onClick: () => set({ type: t.type, value: defaultValue(t.type) }, 'Change constant type'),
    })));
  return (
    <div className={`lf-const wire-${data.wireClass} ${selected ? 'selected' : ''} ${dbg}`} onDoubleClick={onDouble} onContextMenu={onMenu}
      title={tr('constView.constant', { typeLabel: data.typeLabel })}
      id={a11yNodeId(ctx.docId, id)} role="group" aria-roledescription={tr('a11y.constRole')}
      aria-label={nodeName({ type: 'lfConst', valueText: formatValue(data.type, data.value), typeLabel: data.typeLabel, errors: data.errors })}>
      {editing !== null ? (
        <input ref={box} className="nodrag lf-const-input" autoFocus value={editing} onChange={(e) => setEditing(e.target.value)}
          aria-label={tr('a11y.constValue')}
          onBlur={(e) => {
            if (cancelled.current) cancelled.current = false;
            else commit();
            refocus(e.currentTarget);
          }} onKeyDown={(e) => {
            // From the keyboard, Enter and Escape hand focus back to the canvas, and the blur commits (or not) once.
            if (e.key === 'Enter') {
              if (fromKeyboard.current) refocus(e.currentTarget);
              else commit();
            }
            if (e.key === 'Escape') {
              cancelled.current = true;
              setEditing(null);
              refocus(e.currentTarget);
            }
            e.stopPropagation();
          }} />
      ) : (
        <span className="lf-const-value">{formatValue(data.type, data.value)}</span>
      )}
      <Handle type="source" position={Position.Right} id={handleId('o', 'value')} className={`lf-port wire-${data.wireClass}`} title={tr('common.value', { typeLabel: data.typeLabel })}
        aria-label={tr('a11y.outputPort', { port: portName({ label: tr('a11y.valuePort'), typeLabel: data.typeLabel }) })} />
    </div>
  );
}
