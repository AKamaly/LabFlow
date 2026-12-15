// Type definition (.lftype) editor: the type's name, what it is, its record fields or choices, the control it
// places, and which open programs use it. Self-contained: the shell owns the file and calls propagateTypedef on Apply.
import { useState } from 'react';
import { CONTROL_KINDS } from '../../shared/model/schema';
import type { TypeDefDoc } from '../../shared/model/typedef';
import type { ControlKind } from '../../shared/model/types';
import { typeLabel } from '../../shared/types/datatype';
import {
  addChoice, addField, removeChoice, removeField, renameChoice, renameField, ROOT_TYPES, setFieldType, setRootKind, SIMPLE_TYPES, typeKey,
} from './typedef-edit';
import './typedef.css';
import { t } from '../i18n';

export interface TypeDefEditorProps {
  doc: TypeDefDoc;
  onChange: (next: TypeDefDoc) => void;
  /** Open programs that use this type, with how many items and constants each has. */
  usedBy?: { program: string; uses: number }[];
  /** Pushes the edit into every program that uses the type. The button shows only when this is given. */
  onApply?: () => void;
  /** True when there are edits not yet applied. */
  dirty?: boolean;
}

function NameInput({ value, onCommit, label }: { value: string; onCommit: (v: string) => string | null; label: string }): JSX.Element {
  const [text, setText] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState(value);
  if (value !== last) {
    setLast(value);
    setText(value);
    setError(null);
  }
  const commit = () => {
    if (text === value) return;
    setError(onCommit(text));
  };
  return (
    <>
      <input className="lf-td-input" aria-label={label} value={text} aria-invalid={error ? 'true' : 'false'} title={error ?? undefined}
        onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
      {error && <span className="lf-td-err">{error}</span>}
    </>
  );
}

export function TypeDefEditor({ doc, onChange, usedBy = [], onApply, dirty = false }: TypeDefEditorProps): JSX.Element {
  const root = typeKey(doc.type);
  const applyResult = (r: { doc: TypeDefDoc } | { error: string }): string | null => {
    if ('error' in r) return r.error;
    onChange(r.doc);
    return null;
  };
  const programs = usedBy.length;

  return (
    <div className="lf-td" role="region" aria-label={t('typeDefEditor.typeDefinition', { name: doc.name })}>
      <div className="lf-td-head">
        <span className="lf-td-kicker">{t('common.type')}</span>
        <input className="lf-td-name" aria-label={t('typeDefEditor.typeName')} value={doc.name}
          onChange={(e) => onChange({ ...doc, name: e.target.value })} onBlur={(e) => !e.target.value.trim() && onChange({ ...doc, name: 'Type' })} />
      </div>

      <div className="lf-td-body">
        <div className="lf-td-row">
          <span className="lf-td-label">{t('typeDefEditor.holds')}</span>
          <select className="lf-td-select" aria-label={t('typeDefEditor.whatTheTypeHolds')} value={root} onChange={(e) => onChange(setRootKind(doc, e.target.value))}>
            {root === 'other' && <option value="other" disabled>{typeLabel(doc.type)}</option>}
            {ROOT_TYPES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </div>
        <div className="lf-td-row">
          <span className="lf-td-label">{t('quickAdd.control')}</span>
          <select className="lf-td-select" aria-label={t('typeDefEditor.controlKind')} value={doc.control.kind}
            onChange={(e) => onChange({ ...doc, control: { ...doc.control, kind: e.target.value as ControlKind } })}>
            {CONTROL_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </div>

        {doc.type.k === 'record' && (
          <div className="lf-td-list" aria-label={t('common.fields')}>
            <div className="lf-td-list-h">
              <span>{t('common.fields')}</span>
              <button type="button" className="lf-td-btn" onClick={() => onChange(addField(doc))}>{t('common.addField')}</button>
            </div>
            {doc.type.fields.map((f, i) => {
              const key = typeKey(f.type);
              return (
                <div className="lf-td-row" key={`${i}-${f.name}`}>
                  <NameInput value={f.name} label={t('inspector.fieldName', { value: i + 1 })} onCommit={(v) => applyResult(renameField(doc, i, v))} />
                  <select className="lf-td-select" aria-label={t('common.fieldType', { name: f.name })} value={key} onChange={(e) => onChange(setFieldType(doc, i, e.target.value))}>
                    {key === 'other' && <option value="other" disabled>{typeLabel(f.type)}</option>}
                    {SIMPLE_TYPES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                  </select>
                  <button type="button" className="lf-td-x" aria-label={t('common.removeField', { name: f.name })} onClick={() => onChange(removeField(doc, i))}>×</button>
                </div>
              );
            })}
          </div>
        )}

        {doc.type.k === 'enum' && (
          <div className="lf-td-list" aria-label={t('typeDefEditor.choices')}>
            <div className="lf-td-list-h">
              <span>{t('typeDefEditor.choices')}</span>
              <button type="button" className="lf-td-btn" onClick={() => onChange(addChoice(doc))}>{t('typeDefEditor.addChoice')}</button>
            </div>
            {doc.type.items.map((item, i) => (
              <div className="lf-td-row" key={`${i}-${item}`}>
                <NameInput value={item} label={t('typeDefEditor.choice', { value: i + 1 })} onCommit={(v) => applyResult(renameChoice(doc, i, v))} />
                <button type="button" className="lf-td-x" aria-label={t('typeDefEditor.removeChoice', { item })} onClick={() => onChange(removeChoice(doc, i))}>×</button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="lf-td-foot">
        <span className="lf-td-uses">
          {programs === 0 ? t('typeDefEditor.noOpenProgramUsesThis') : t('typeDefEditor.usedInOpenProgram', { count: programs })}
          {usedBy.map((u) => <span key={u.program} className="lf-td-chip">{u.program.split('/').pop()} ({u.uses})</span>)}
        </span>
        {onApply && (
          <button type="button" className="lf-td-btn" data-primary="true" disabled={!dirty} onClick={onApply}>
            {programs > 0 ? t('typeDefEditor.applyToProgram', { count: programs }) : t('typeDefEditor.apply')}
          </button>
        )}
      </div>
    </div>
  );
}
