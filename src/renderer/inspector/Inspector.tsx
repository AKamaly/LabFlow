// The Inspector: a floating panel (Cmd+I) that edits the selected node, panel item, or the program.
import './inspector.css';
import { useEffect, useState } from 'react';
import { resolveFrame } from '../../shared/model/apply';
import { defaultValue, typeLabel, type DataType } from '../../shared/types/datatype';
import { REENTRANCY_MODES, type DiagramNode, type EditOp, type FramePath, type PanelItem, type ProgramDoc, type Reentrancy } from '../../shared/model/types';
import { SIMPLE_TYPES, STRUCTURE_TITLES } from '../diagram/create';
import { formatValue, parseValue } from '../diagram/ConstView';
import { isStructure, shiftsOf, tunnelsOf } from '../diagram/model';
import { EXTRA_STRUCTURE_TITLES, isExtraStructure } from '../diagram/structure-extras';
import { StructureSettings } from '../diagram/StructureSettings';
import { removePortOps } from '../diagram/StructureView';
import { useCatalog } from '../store/catalog';
import { applyOps, useMirror } from '../store/mirror';
import { fieldLabel, formFieldsFromJsonSchema, type Field } from './zod-form';
import { fieldValue, panelItemFields, propPatch } from '../panel/item-fields';
import { isChartKind } from '../../shared/charts';
import { CHART_SETTING_KEYS, ChartSettings } from '../charts/ChartSettings';
import { t as tr } from '../i18n';
import { conformNumber, isIntKind, NUMERIC_REPRESENTATIONS, numericKindOf, type NumericKind } from '../../shared/types/numeric';
import { REPRESENTATION_LABELS } from '../panel/representation';

const ICON_GLYPHS: ProgramDoc['icon']['glyph'][] = ['none', 'wave', 'meter', 'gear', 'file', 'check', 'loop'];
const typeKey = (t: DataType) => JSON.stringify(t);

/** A text input that commits on Enter or blur, not on every key. */
function CommitInput({ value, onCommit, multiline, type = 'text', min, max, placeholder, ariaLabel }: {
  value: string; onCommit: (v: string) => void; multiline?: boolean; type?: 'text' | 'number'; min?: number; max?: number;
  placeholder?: string; ariaLabel?: string;
}): JSX.Element {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => v !== value && onCommit(v);
  if (multiline) {
    return <textarea aria-label={ariaLabel} value={v} placeholder={placeholder} rows={3} onChange={(e) => setV(e.target.value)} onBlur={commit} />;
  }
  return (
    <input aria-label={ariaLabel} type={type} value={v} min={min} max={max} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setV(value);
      }} />
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }): JSX.Element {
  return (
    <label className="lf-insp-row">
      <span className="lf-insp-label">{label}</span>
      <span className="lf-insp-control">{children}</span>
    </label>
  );
}

function TypeSelect({ value, onChange, ariaLabel }: { value: DataType; onChange: (t: DataType) => void; ariaLabel?: string }): JSX.Element {
  const known = SIMPLE_TYPES.some((t) => typeKey(t.type) === typeKey(value));
  return (
    <select aria-label={ariaLabel} value={typeKey(value)} onChange={(e) => onChange(JSON.parse(e.target.value) as DataType)}>
      {!known ? <option value={typeKey(value)}>{typeLabel(value)}</option> : null}
      {SIMPLE_TYPES.map((t) => <option key={t.label} value={typeKey(t.type)}>{t.label}</option>)}
    </select>
  );
}

/** The numeric representation menu (i8 to u64, single, double, extended, complex). */
function RepresentationSelect({ value, onChange }: { value: NumericKind; onChange: (k: NumericKind) => void }): JSX.Element {
  return (
    <select aria-label={tr('inspector.representation')} value={value} onChange={(e) => onChange(e.target.value as NumericKind)}>
      {NUMERIC_REPRESENTATIONS.map((k) => <option key={k} value={k}>{tr(REPRESENTATION_LABELS[k])}</option>)}
    </select>
  );
}

/** The value kept across a representation change: converted (saturating), or the new kind's default. */
function reValue(k: NumericKind, v: unknown): unknown {
  try {
    const out = conformNumber(k, v && typeof v === 'object' && 're' in (v as object) && !(k === 'c64' || k === 'c128') ? (v as { re: number }).re : v);
    return out === undefined ? defaultValue({ k } as DataType) : out;
  } catch {
    return defaultValue({ k } as DataType);
  }
}

/** One config field, by its Field control. */
export function FieldEditor({ field, value, onChange }: { field: Field; value: unknown; onChange: (v: unknown) => void }): JSX.Element {
  switch (field.control) {
    case 'text':
      return <CommitInput ariaLabel={field.label} value={String(value ?? '')} onCommit={onChange} />;
    case 'number':
      return <CommitInput ariaLabel={field.label} type="number" min={field.min} max={field.max} value={value === undefined ? '' : String(value)}
        onCommit={(s) => s.trim() !== '' && !Number.isNaN(Number(s)) && onChange(Number(s))} />;
    case 'bool':
      return <input aria-label={field.label} type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />;
    case 'select':
      return (
        <select aria-label={field.label} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          {value === undefined ? <option value="" /> : null}
          {field.options?.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
    case 'list': {
      const list = Array.isArray(value) ? (value as string[]) : [];
      return (
        <span className="lf-insp-list">
          {list.map((s, i) => (
            <span key={i} className="lf-insp-list-row">
              <CommitInput value={s} onCommit={(v) => onChange(list.map((x, j) => (j === i ? v : x)))} />
              <button title={tr('common.remove')} onClick={() => onChange(list.filter((_, j) => j !== i))}>×</button>
            </span>
          ))}
          <button className="lf-insp-add" onClick={() => onChange([...list, `item${list.length + 1}`])}>{tr('common.add2')}</button>
        </span>
      );
    }
    case 'fields': {
      const fields = Array.isArray(value) ? (value as { name: string; type: DataType }[]) : [];
      return (
        <span className="lf-insp-list">
          {fields.map((f, i) => (
            <span key={i} className="lf-insp-list-row">
              <CommitInput ariaLabel={tr('inspector.fieldName', { value: i + 1 })} value={f.name} onCommit={(v) => onChange(fields.map((x, j) => (j === i ? { ...x, name: v } : x)))} />
              <TypeSelect ariaLabel={tr('inspector.fieldType', { value: i + 1 })} value={f.type} onChange={(t) => onChange(fields.map((x, j) => (j === i ? { ...x, type: t } : x)))} />
              <button title={tr('common.remove')} onClick={() => onChange(fields.filter((_, j) => j !== i))}>×</button>
            </span>
          ))}
          <button className="lf-insp-add" onClick={() => onChange([...fields, { name: `field${fields.length + 1}`, type: { k: 'f64' } }])}>{tr('inspector.addField')}</button>
        </span>
      );
    }
    default:
      return <pre className="lf-insp-json">{JSON.stringify(value, null, 1) ?? tr('inspector.none')}</pre>;
  }
}

function NodeInspector({ docId, frame, node }: { docId: string; frame: FramePath; node: DiagramNode }): JSX.Element {
  const catalog = useCatalog((s) => s.catalog);
  const doc = useMirror((s) => s.docs[docId]);
  const meta = catalog.get(node.kind);
  const apply = (ops: EditOp[], label: string) => void applyOps(docId, ops, label);
  const setConfig = (config: Record<string, unknown>, label = 'Edit config') => apply([{ op: 'setNodeConfig', frame, id: node.id, config }], label);
  const title = meta?.title ?? (isStructure(node.kind) ? STRUCTURE_TITLES[node.kind] : isExtraStructure(node.kind) ? EXTRA_STRUCTURE_TITLES[node.kind]
    : node.kind === 'const' ? tr('inspector.constant')
    : node.kind === 'terminal' ? tr('inspector.terminal') : node.kind === 'sub' ? tr('toFlow.subprogram') : node.kind);

  let form: JSX.Element;
  if (node.kind === 'const') {
    const t = (node.config['type'] as DataType | undefined) ?? { k: 'f64' };
    form = (
      <>
        <Row label={tr('common.type')}><TypeSelect ariaLabel={tr('common.type')} value={t} onChange={(nt) => setConfig({ type: nt, value: defaultValue(nt) }, 'Change constant type')} /></Row>
        {numericKindOf(t) ? (
          <Row label={tr('inspector.representation')}>
            <RepresentationSelect value={numericKindOf(t)!} onChange={(k) => setConfig({ type: { k }, value: reValue(k, node.config['value']) }, 'Change representation')} />
          </Row>
        ) : null}
        <Row label={tr('common.value2')}>
          <CommitInput ariaLabel={tr('common.value2')} value={formatValue(t, node.config['value'])} onCommit={(s) => {
            try {
              setConfig({ value: parseValue(t, s) }, 'Edit constant');
            } catch (e) {
              useMirror.getState().toast((e as Error).message, 'bad');
            }
          }} />
        </Row>
      </>
    );
  } else if (node.kind === 'terminal') {
    const item = doc?.panel.items.find((i) => i.id === node.config['item']);
    form = <Row label={tr('inspector.panelItem')}><span className="lf-insp-static">{item ? `${item.label} (${item.role})` : tr('inspector.missing')}</span></Row>;
  } else if (node.kind === 'feedback') {
    // The Feedback Node holds one type, like a shift register.
    const t = (node.config['type'] as DataType | undefined) ?? { k: 'f64' };
    form = <Row label={tr('common.type')}><TypeSelect ariaLabel={tr('inspector.feedbackType')} value={t} onChange={(nt) => setConfig({ type: nt }, 'Change feedback type')} /></Row>;
  } else if (node.kind === 'sub') {
    form = <Row label={tr('inspector.program')}><CommitInput ariaLabel={tr('inspector.programPath')} value={String(node.config['path'] ?? '')} onCommit={(v) => setConfig({ path: v }, 'Change subprogram')} /></Row>;
  } else if (isExtraStructure(node.kind) || node.kind === 'poly') {
    // timing, conditions, enabled frame, in-place pairs, the polymorphic instance.
    form = <StructureSettings frame={frame} node={node} onEdit={(op) => apply([op], 'Edit structure settings')} />;
  } else if (isStructure(node.kind)) {
    form = (
      <>
        {node.kind === 'loop.while' ? (
          <Row label={tr('common.stop')}>
            <select aria-label={tr('common.stop')} value={node.config['stopWhen'] === 'false' ? 'false' : 'true'} onChange={(e) => setConfig({ stopWhen: e.target.value })}>
              <option value="true">{tr('common.stopIfTrue')}</option>
              <option value="false">{tr('common.continueIfTrue')}</option>
            </select>
          </Row>
        ) : null}
        {node.kind === 'loop.for' ? (
          <Row label={tr('structureView.stopTerminal')}>
            <input aria-label={tr('structureView.stopTerminal')} type="checkbox" checked={node.config['stopTerminal'] === true} onChange={(e) => (e.target.checked
              ? setConfig({ stopTerminal: true }, 'Add stop terminal')
              : doc && apply(removePortOps(doc, frame, node.id, 'stop', { stopTerminal: false }), 'Remove stop terminal'))} />
          </Row>
        ) : null}
        {node.kind === 'loop.for' && node.config['stopTerminal'] === true ? (
          <Row label={tr('common.stop')}>
            <select aria-label={tr('common.stop')} value={node.config['stopWhen'] === 'false' ? 'false' : 'true'} onChange={(e) => setConfig({ stopWhen: e.target.value })}>
              <option value="true">{tr('common.stopIfTrue')}</option>
              <option value="false">{tr('common.continueIfTrue')}</option>
            </select>
          </Row>
        ) : null}
        {node.kind === 'case' ? (
          <Row label={tr('inspector.ignoreCase')}>
            <input aria-label={tr('inspector.ignoreCase')} type="checkbox" checked={node.config['ignoreCase'] === true}
              onChange={(e) => setConfig({ ignoreCase: e.target.checked }, 'Case: ignore case')} />
          </Row>
        ) : null}
        <Row label={tr('inspector.frames')}><span className="lf-insp-static">{node.frames?.length ?? 0}</span></Row>
        <Row label={tr('inspector.tunnels')}><span className="lf-insp-static">{tunnelsOf(node).map((t) => `${t.dir} ${t.mode}`).join(', ') || tr('inspector.none')}</span></Row>
        <Row label={tr('inspector.shiftRegisters')}><span className="lf-insp-static">{shiftsOf(node).map((s) => typeLabel(s.type)).join(', ') || tr('inspector.none')}</span></Row>
      </>
    );
  } else {
    const fields = meta ? formFieldsFromJsonSchema(meta.configSchema) : [];
    const props = ((meta?.configSchema as { properties?: Record<string, { default?: unknown }> } | undefined)?.properties) ?? {};
    form = fields.length ? (
      <>
        {fields.map((f) => (
          <Row key={f.key} label={f.label}>
            <FieldEditor field={f} value={node.config[f.key] ?? props[f.key]?.default} onChange={(v) => setConfig({ [f.key]: v }, `Edit ${f.label.toLowerCase()}`)} />
          </Row>
        ))}
      </>
    ) : <div className="lf-insp-note">{meta ? tr('inspector.thisNodeHasNoSettings') : tr('inspector.unknownNodeKind', { kind: node.kind })}</div>;
  }

  return (
    <>
      <div className="lf-insp-head"><span className="lf-insp-title">{title}</span><span className="lf-insp-kind">{node.kind}</span></div>
      <Row label={tr('common.label')}><CommitInput ariaLabel={tr('common.label')} value={node.label ?? ''} placeholder={title} onCommit={(v) => apply([{ op: 'setLabel', frame, id: node.id, label: v }], 'Rename node')} /></Row>
      <div className="lf-insp-section">{tr('inspector.configuration')}</div>
      {form}
      {meta?.doc ? (<><div className="lf-insp-section">{tr('inspector.about')}</div><p className="lf-insp-doc">{meta.doc}</p></>) : null}
    </>
  );
}

function PanelItemInspector({ docId, item }: { docId: string; item: PanelItem }): JSX.Element {
  const update = (patch: Partial<Omit<PanelItem, 'id'>>, label: string) => void applyOps(docId, [{ op: 'updatePanelItem', id: item.id, patch }], label);
  // Chart settings have their own editor; the field list shows the rest.
  return (
    <>
      <div className="lf-insp-head"><span className="lf-insp-title">{item.label}</span><span className="lf-insp-kind">{item.kind} {item.role}</span></div>
      <Row label={tr('common.label')}><CommitInput ariaLabel={tr('common.label')} value={item.label} onCommit={(v) => update({ label: v }, 'Rename item')} /></Row>
      <Row label={tr('inspector.showLabel')}><input aria-label={tr('inspector.showLabel')} type="checkbox" checked={item.showLabel} onChange={(e) => update({ showLabel: e.target.checked }, 'Show label')} /></Row>
      {item.role === 'control' ? (
        <Row label={tr('common.type')}><TypeSelect ariaLabel={tr('common.type')} value={item.type} onChange={(t) => update({ type: t, value: defaultValue(t) }, 'Change type')} /></Row>
      ) : <Row label={tr('common.type')}><span className="lf-insp-static">{typeLabel(item.type)}</span></Row>}
      {item.kind === 'numeric' && numericKindOf(item.type) ? (
        <Row label={tr('inspector.representation')}>
          <RepresentationSelect value={numericKindOf(item.type)!} onChange={(k) => {
            // Whole number kinds show no decimals by default, floating point kinds show three.
            const fmt = item.props['format'];
            const props = isIntKind(k) && (fmt === undefined || fmt === '%.3f') ? { ...item.props, format: '%d' }
              : !isIntKind(k) && fmt === '%d' ? { ...item.props, format: '%.3f' } : item.props;
            update({ type: { k }, value: reValue(k, item.value), props }, 'Change representation');
          }} />
        </Row>
      ) : null}
      {isChartKind(item.kind) ? <ChartSettings item={item} onUpdate={update} /> : null}
      <div className="lf-insp-section">{tr('common.properties')}</div>
      {/* The panel decides which props show and what an edit patches (item-fields.ts). */}
      {panelItemFields(item).filter((f) => !isChartKind(item.kind) || !CHART_SETTING_KEYS.includes(f.key)).map((f) => (
        <Row key={f.key} label={fieldLabel(f.key)}>
          <FieldEditor field={{ ...f, label: fieldLabel(f.key) }} value={fieldValue(item, f.key)} onChange={(nv) => update(propPatch(item, f.key, nv), `Edit ${f.key}`)} />
        </Row>
      ))}
    </>
  );
}

function ConnectorList({ docId, doc, side }: { docId: string; doc: ProgramDoc; side: 'inputs' | 'outputs' }): JSX.Element {
  const ids = doc.connector[side];
  const role = side === 'inputs' ? 'control' : 'indicator';
  const byId = new Map(doc.panel.items.map((i) => [i.id, i]));
  const free = doc.panel.items.filter((i) => i.role === role && !ids.includes(i.id));
  const set = (next: string[]) => void applyOps(docId, [{ op: 'setConnector', inputs: side === 'inputs' ? next : doc.connector.inputs,
    outputs: side === 'outputs' ? next : doc.connector.outputs }], 'Edit connector');
  const move = (i: number, d: number) => {
    const next = [...ids];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    set(next);
  };
  return (
    <span className="lf-insp-list">
      {ids.map((id, i) => (
        <span key={id} className="lf-insp-list-row">
          <span className="lf-insp-static grow">{byId.get(id)?.label ?? id}</span>
          <button title={tr('inspector.moveUp')} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
          <button title={tr('inspector.moveDown')} disabled={i === ids.length - 1} onClick={() => move(i, 1)}>↓</button>
          <button title={tr('common.remove')} onClick={() => set(ids.filter((x) => x !== id))}>×</button>
        </span>
      ))}
      {free.length ? (
        <select aria-label={side === 'inputs' ? tr('inspector.addInput') : tr('inspector.addOutput')} value="" onChange={(e) => e.target.value && set([...ids, e.target.value])}>
          <option value="">{side === 'inputs' ? tr('inspector.addAnInput') : tr('inspector.addAnOutput')}</option>
          {free.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
        </select>
      ) : ids.length ? null : <span className="lf-insp-note">{role === 'control' ? tr('inspector.noControlsToAdd') : tr('inspector.noIndicatorsToAdd')}</span>}
    </span>
  );
}

const reentrancyLabel = (m: Reentrancy): string => (m === 'nonReentrant' ? tr('inspector.reentrancyNonReentrant')
  : m === 'preallocated' ? tr('inspector.reentrancyPreallocated') : tr('inspector.reentrancyShared'));

function ProgramInspector({ docId, doc }: { docId: string; doc: ProgramDoc }): JSX.Element {
  const meta = (m: { name?: string; description?: string; icon?: ProgramDoc['icon']; reentrancy?: Reentrancy }, label: string) =>
    void applyOps(docId, [{ op: 'setMeta', ...m }], label);
  return (
    <>
      <div className="lf-insp-head"><span className="lf-insp-title">{doc.name}</span><span className="lf-insp-kind">{tr('inspector.program2')}</span></div>
      <Row label={tr('common.name')}><CommitInput ariaLabel={tr('common.name')} value={doc.name} onCommit={(v) => v.trim() && meta({ name: v.trim() }, 'Rename program')} /></Row>
      <Row label={tr('inspector.description')}><CommitInput ariaLabel={tr('inspector.description')} multiline value={doc.description} onCommit={(v) => meta({ description: v }, 'Edit description')} /></Row>
      <div className="lf-insp-section">{tr('inspector.icon')}</div>
      <Row label={tr('ops.text')}><CommitInput ariaLabel={tr('inspector.iconText')} value={doc.icon.text} onCommit={(v) => meta({ icon: { ...doc.icon, text: v.slice(0, 12) } }, 'Edit icon')} /></Row>
      <Row label={tr('inspector.glyph')}>
        <select aria-label={tr('inspector.iconGlyph')} value={doc.icon.glyph} onChange={(e) => meta({ icon: { ...doc.icon, glyph: e.target.value as ProgramDoc['icon']['glyph'] } }, 'Edit icon')}>
          {ICON_GLYPHS.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
      </Row>
      <div className="lf-insp-section">{tr('inspector.execution')}</div>
      <Row label={tr('inspector.reentrancy')}>
        <select aria-label={tr('inspector.reentrancy')} value={doc.reentrancy ?? ''} title={tr('inspector.reentrancyHelp')}
          onChange={(e) => e.target.value && meta({ reentrancy: e.target.value as Reentrancy }, 'Change reentrancy')}>
          {doc.reentrancy === undefined ? <option value="">{tr('inspector.reentrancyLegacy')}</option> : null}
          {REENTRANCY_MODES.map((m) => <option key={m} value={m}>{reentrancyLabel(m)}</option>)}
        </select>
      </Row>
      <div className="lf-insp-section">{tr('inspector.connector')}</div>
      <Row label={tr('common.inputs')}><ConnectorList docId={docId} doc={doc} side="inputs" /></Row>
      <Row label={tr('common.outputs')}><ConnectorList docId={docId} doc={doc} side="outputs" /></Row>
    </>
  );
}

export function Inspector(): JSX.Element | null {
  const open = useMirror((s) => s.docks.inspector);
  const docId = useMirror((s) => s.activeDoc);
  const doc = useMirror((s) => (s.activeDoc ? s.docs[s.activeDoc] : undefined));
  const sel = useMirror((s) => s.selection);
  if (!open) return null;
  let body: JSX.Element;
  if (!docId || !doc) {
    body = <div className="lf-insp-note">{tr('inspector.openAProgramToInspect')}</div>;
  } else if (sel.kind === 'diagram' && sel.docId === docId && sel.items.length === 1 && sel.items[0].type === 'node') {
    const it = sel.items[0];
    let node: DiagramNode | undefined;
    try {
      node = resolveFrame(doc.diagram, it.frame).nodes.find((n) => n.id === it.id);
    } catch {
      node = undefined;
    }
    body = node ? <NodeInspector key={`${it.frame}/${it.id}`} docId={docId} frame={it.frame} node={node} /> : <ProgramInspector docId={docId} doc={doc} />;
  } else if (sel.kind === 'diagram' && sel.docId === docId && sel.items.length > 0) {
    body = <div className="lf-insp-note">{tr('inspector.itemsSelected', { count: sel.items.length })}</div>;
  } else if (sel.kind === 'panelItem' && sel.docId === docId && sel.ids.length) {
    const item = doc.panel.items.find((i) => i.id === sel.ids[0]);
    body = item ? <PanelItemInspector key={item.id} docId={docId} item={item} /> : <ProgramInspector docId={docId} doc={doc} />;
  } else {
    body = <ProgramInspector docId={docId} doc={doc} />;
  }
  return (
    <div className="lf-inspector" role="dialog" aria-label={tr('inspector.inspector')} data-testid="inspector">
      <div className="lf-insp-bar">
        <span>{tr('inspector.inspector')}</span>
        <button title={tr('inspector.closeCmdI')} onClick={() => useMirror.getState().toggleDock('inspector', false)}>×</button>
      </div>
      <div className="lf-insp-body">{body}</div>
    </div>
  );
}
