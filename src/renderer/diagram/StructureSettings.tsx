// Settings for the structure and call kinds of Tasks 39, 70 and 73: timed loop timing, conditional disable
// conditions, which Disable frame is enabled, in-place pairs and the instance of a polymorphic call.
// Every change is an EditOp, so undo works through main like any other edit.
import type { DiagramNode, EditOp, FramePath } from '../../shared/model/types';
import { extraFrameLabel } from './structure-extras';
import './structure-settings.css';
import { t } from '../i18n';

export interface StructureSettingsProps {
  frame: FramePath;
  node: DiagramNode;
  /** For a `poly` node: the instance labels from its .lfpoly file, in order. */
  instances?: string[];
  /** Compile errors on this node, shown under the settings. */
  errors?: string[];
  onEdit(op: EditOp): void;
}

function NumberField({ label, value, min, step, onChange }: { label: string; value: number; min?: number; step?: number; onChange(v: number): void }): JSX.Element {
  return (
    <label className="lf-ss-row">
      <span>{label}</span>
      <input type="number" value={value} min={min} step={step ?? 1}
        onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(v); }} />
    </label>
  );
}

export function StructureSettings({ frame, node, instances, errors, onEdit }: StructureSettingsProps): JSX.Element | null {
  const cfg = node.config;
  const set = (config: Record<string, unknown>) => onEdit({ op: 'setNodeConfig', frame, id: node.id, config });
  const frames = node.frames ?? [];
  let body: JSX.Element | null = null;

  if (node.kind === 'loop.timed') {
    body = (
      <>
        <NumberField label={t('structureSettings.periodMs')} value={Number(cfg['periodMs'] ?? 10)} min={1} onChange={(v) => set({ periodMs: v })} />
        <NumberField label={t('structureSettings.offsetMs')} value={Number(cfg['offsetMs'] ?? 0)} min={0} onChange={(v) => set({ offsetMs: v })} />
        <NumberField label={t('structureSettings.priority')} value={Number(cfg['priority'] ?? 100)} min={1} onChange={(v) => set({ priority: Math.round(v) })} />
        <p className="lf-ss-note">{t('structureSettings.timingIsBestEffortOn')}</p>
      </>
    );
  } else if (node.kind === 'disable.cond') {
    body = (
      <>
        {frames.map((f, k) => (
          <div className="lf-ss-frame" key={f.id}>
            <span className="lf-ss-index">{k}</span>
            <input className="lf-ss-cond" type="text" disabled={!!f.isDefault} aria-label={t('structureSettings.conditionOfFrame', { k })}
              value={f.isDefault ? 'Default' : String(f.config?.['condition'] ?? '')} placeholder='TARGET == "mac"'
              onChange={(e) => onEdit({ op: 'setFrameConfig', frame, node: node.id, frameId: f.id, config: { condition: e.target.value } })} />
            <label className="lf-ss-check">
              <input type="radio" name={`def-${node.id}`} checked={!!f.isDefault}
                onChange={() => frames.forEach((g) => onEdit({ op: 'setFrameMatch', frame, node: node.id, frameId: g.id, match: g.match ?? [], isDefault: g.id === f.id }))} />
              {t('model.default')}
            </label>
          </div>
        ))}
        <p className="lf-ss-note">{t('structureSettings.theFirstFrameWhoseCondition')}</p>
      </>
    );
  } else if (node.kind === 'disable.always') {
    body = (
      <>
        {frames.map((f, k) => (
          <label className="lf-ss-frame" key={f.id}>
            <span className="lf-ss-index">{k}</span>
            <input type="radio" name={`en-${node.id}`} checked={f.config?.['enabled'] === true}
              onChange={() => frames.forEach((g) => onEdit({ op: 'setFrameConfig', frame, node: node.id, frameId: g.id, config: { enabled: g.id === f.id } }))} />
            <span>{extraFrameLabel(node.kind, f, k)}</span>
          </label>
        ))}
        <p className="lf-ss-note">{t('structureSettings.onlyTheEnabledFrameIs')}</p>
      </>
    );
  } else if (node.kind === 'inplace') {
    const pairs = (Array.isArray(cfg['pairs']) ? cfg['pairs'] : []) as { id: string; kind: string; name?: string }[];
    const KIND: Record<string, string> = { index: t('structureSettings.listElement'), field: t('structureSettings.recordField'), attr: t('structureSettings.variantAttribute') };
    body = (
      <>
        {pairs.length === 0 && <p className="lf-ss-note">{t('structureSettings.noBorderPairsYet')}</p>}
        {pairs.map((p) => (
          <div className="lf-ss-frame" key={p.id}>
            <span className="lf-ss-index">{p.id}</span>
            <span>{KIND[p.kind] ?? p.kind}</span>
            {p.kind !== 'index' && (
              <input className="lf-ss-cond" type="text" aria-label={t('structureSettings.nameOfPair', { id: p.id })} value={p.name ?? ''}
                onChange={(e) => set({ pairs: pairs.map((q) => (q.id === p.id ? { ...q, name: e.target.value } : q)) })} />
            )}
          </div>
        ))}
        <div className="lf-ss-buttons">
          {(['index', 'field', 'attr'] as const).map((k) => (
            <button type="button" key={k} onClick={() => {
              let n = pairs.length;
              while (pairs.some((p) => p.id === `p${n}`)) n++;
              set({ pairs: [...pairs, { id: `p${n}`, kind: k, ...(k === 'index' ? {} : { name: '' }) }] });
            }}>{t('structureSettings.add', { name: KIND[k].toLowerCase() })}</button>
          ))}
        </div>
      </>
    );
  } else if (node.kind === 'poly') {
    const current = typeof cfg['instance'] === 'string' ? cfg['instance'] : '';
    body = (
      <label className="lf-ss-row">
        <span>{t('structureSettings.instance')}</span>
        <select value={current} aria-label={t('structureSettings.instance')} onChange={(e) => set({ instance: e.target.value || undefined })}>
          <option value="">{t('structureSettings.automaticFromTheWires')}</option>
          {(instances ?? []).map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      </label>
    );
  }
  if (!body) return null;
  return (
    <section className="lf-ss" aria-label={t('structureSettings.structureSettings')}>
      {body}
      {errors?.map((e) => <p className="lf-ss-error" key={e}>{e}</p>)}
    </section>
  );
}
