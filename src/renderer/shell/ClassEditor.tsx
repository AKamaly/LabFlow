// Class Editor: the fields table and the methods list of one .lfclass file. Self-contained: the
// shell passes the doc and handlers. Every change goes out as a whole new ClassDoc through onChange.
// ClassSheet opens it from the project tree, saves through the class-file IPC channel, and "New Method" /
// "Override…" create the method program with newMethodProgram() in main, then open it.
import { useState } from 'react';
import { overridableMethods, type ClassDoc, type ClassField, type ClassMethod } from '../../shared/model/classdoc';
import { typeLabel, type DataType } from '../../shared/types/datatype';
import './class-editor.css';
import { t as tr } from '../i18n';

export interface ClassEditorProps {
  doc: ClassDoc;
  /** Absolute path of the .lfclass file. */
  path: string;
  /** The parent chain, nearest first (for Override… and the inherited fields). Empty for a root class. */
  ancestors: ClassDoc[];
  onChange(doc: ClassDoc): void;
  onOpenMethod(m: ClassMethod): void;
  /** Creates the method program and adds the method; a rejected promise shows its message. */
  onNewMethod(name: string): Promise<void> | void;
  onOverride(name: string): Promise<void> | void;
  onChooseParent?(): void;
}

/** Field types offered in the table. Lists, records and objects are set in the Inspector. */
const FIELD_TYPES: { label: string; type: DataType }[] = [
  { label: tr('classEditor.number'), type: { k: 'f64' } }, { label: tr('classEditor.integer'), type: { k: 'i32' } }, { label: 'true/false', type: { k: 'bool' } },
  { label: tr('classEditor.text'), type: { k: 'string' } }, { label: tr('classEditor.path'), type: { k: 'path' } }, { label: tr('classEditor.listOfNumber'), type: { k: 'array', of: { k: 'f64' } } },
  { label: tr('classEditor.waveform'), type: { k: 'waveform' } }, { label: tr('classEditor.error'), type: { k: 'error' } }, { label: tr('classEditor.instrumentSession'), type: { k: 'session' } },
];

const NAME = /^[A-Za-z_][A-Za-z0-9_ ]*$/;

export function ClassEditor(p: ClassEditorProps): JSX.Element {
  const { doc } = p;
  const [newField, setNewField] = useState('');
  const [newMethod, setNewMethod] = useState<string | null>(null);
  const [overriding, setOverriding] = useState(false);
  const [error, setError] = useState('');

  const inherited = p.ancestors.flatMap((a) => a.fields.map((f) => ({ ...f, from: a.name })));
  const overridable = overridableMethods(doc, p.ancestors);
  const update = (patch: Partial<ClassDoc>) => p.onChange({ ...doc, ...patch });
  const setField = (i: number, patch: Partial<ClassField>) => update({ fields: doc.fields.map((f, k) => (k === i ? { ...f, ...patch } : f)) });
  const setMethod = (i: number, patch: Partial<ClassMethod>) => update({ methods: doc.methods.map((m, k) => (k === i ? { ...m, ...patch } : m)) });

  const addField = () => {
    const name = newField.trim();
    if (!name) return;
    if (!NAME.test(name)) return setError(tr('classEditor.aFieldNameStartsWith'));
    if (doc.fields.some((f) => f.name === name) || inherited.some((f) => f.name === name)) return setError(tr('classEditor.thereIsAlreadyAField', { name }));
    setError('');
    setNewField('');
    update({ fields: [...doc.fields, { name, type: { k: 'f64' }, private: true }] });
  };
  const run = async (fn: () => Promise<void> | void) => {
    try {
      setError('');
      await fn();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  };

  return (
    <div className="lf-cls" aria-label={tr('common.class', { name: doc.name })} data-testid="class-editor">
      <header className="lf-cls-head">
        <span className="lf-cls-glyph" aria-hidden>◇</span>
        <span className="lf-cls-title">{doc.name}</span>
        <span className="lf-cls-parent">
          {doc.parent ? tr('classEditor.inheritsFrom', { name: p.ancestors[0]?.name ?? doc.parent }) : tr('classEditor.noParentClass')}
          {p.onChooseParent ? <button className="lf-cls-link" onClick={p.onChooseParent}>{tr('classEditor.change')}</button> : null}
        </span>
        <span className="lf-cls-path" title={p.path}>{p.path.split('/').pop()}</span>
      </header>

      {error ? <div className="lf-cls-err" role="alert">{error}</div> : null}

      <section className="lf-cls-sec">
        <h3>{tr('common.fields')}</h3>
        <table className="lf-cls-table">
          <thead><tr><th>{tr('common.name')}</th><th>{tr('common.type')}</th><th>{tr('classEditor.private')}</th><th aria-label={tr('classEditor.actions')} /></tr></thead>
          <tbody>
            {doc.fields.map((f, i) => (
              <tr key={f.name}>
                <td><input aria-label={tr('classEditor.fieldName', { name: f.name })} defaultValue={f.name} spellCheck={false}
                  onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== f.name && NAME.test(v)) setField(i, { name: v }); }} /></td>
                <td>
                  <select aria-label={tr('common.fieldType', { name: f.name })} value={FIELD_TYPES.findIndex((t) => typeLabel(t.type) === typeLabel(f.type))}
                    onChange={(e) => setField(i, { type: FIELD_TYPES[Number(e.target.value)].type })}>
                    {FIELD_TYPES.findIndex((t) => typeLabel(t.type) === typeLabel(f.type)) < 0 ? <option value={-1}>{typeLabel(f.type)}</option> : null}
                    {FIELD_TYPES.map((t, k) => <option key={t.label} value={k}>{t.label}</option>)}
                  </select>
                </td>
                <td className="lf-cls-center"><input type="checkbox" aria-label={tr('classEditor.fieldIsPrivate', { name: f.name })} checked={f.private}
                  onChange={(e) => setField(i, { private: e.target.checked })} /></td>
                <td className="lf-cls-center"><button className="lf-cls-icon" aria-label={tr('common.removeField', { name: f.name })} title={tr('classEditor.removeField')}
                  onClick={() => update({ fields: doc.fields.filter((_, k) => k !== i) })}>−</button></td>
              </tr>
            ))}
            {inherited.map((f) => (
              <tr key={`${f.from}.${f.name}`} className="lf-cls-inherited">
                <td>{f.name}</td><td>{typeLabel(f.type)}</td><td className="lf-cls-center">{f.private ? tr('classEditor.yes') : ''}</td>
                <td className="lf-cls-from">{tr('classEditor.from', { from: f.from })}</td>
              </tr>
            ))}
            {!doc.fields.length && !inherited.length ? <tr><td colSpan={4} className="lf-cls-empty">{tr('classEditor.noFieldsYet')}</td></tr> : null}
          </tbody>
        </table>
        <div className="lf-cls-add">
          <input aria-label={tr('classEditor.newFieldName')} placeholder={tr('classEditor.newFieldName')} value={newField} spellCheck={false}
            onChange={(e) => setNewField(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addField(); }} />
          <button className="lf-cls-btn" onClick={addField} disabled={!newField.trim()}>{tr('common.addField')}</button>
        </div>
      </section>

      <section className="lf-cls-sec">
        <h3>{tr('classEditor.methods')}</h3>
        <ul className="lf-cls-methods">
          {doc.methods.map((m, i) => {
            const overrides = p.ancestors.find((a) => a.methods.some((x) => x.name === m.name && x.dynamic));
            return (
              <li key={m.name} className="lf-cls-method">
                <button className="lf-cls-mname" title={m.path} onClick={() => p.onOpenMethod(m)}>
                  <span aria-hidden>ƒ</span> {m.name}
                </button>
                {overrides ? <span className="lf-cls-tag">{tr('classEditor.overrides', { name: overrides.name })}</span> : null}
                <span className="lf-cls-spacer" />
                <label className="lf-cls-check">
                  <input type="checkbox" checked={m.dynamic} disabled={!!overrides} onChange={(e) => setMethod(i, { dynamic: e.target.checked })} />
                  {tr('common.dynamic')}
                </label>
                <select aria-label={tr('classEditor.methodScope', { name: m.name })} value={m.scope} onChange={(e) => setMethod(i, { scope: e.target.value as ClassMethod['scope'] })}>
                  <option value="public">{tr('classEditor.public')}</option>
                  <option value="private">{tr('classEditor.private2')}</option>
                </select>
              </li>
            );
          })}
          {!doc.methods.length ? <li className="lf-cls-empty">{tr('classEditor.noMethodsYet')}</li> : null}
        </ul>
        {newMethod !== null ? (
          <div className="lf-cls-add">
            <input autoFocus aria-label={tr('classEditor.newMethodName')} placeholder={tr('classEditor.methodName')} value={newMethod} spellCheck={false}
              onChange={(e) => setNewMethod(e.target.value)}
              onKeyDown={async (e) => {
                if (e.key === 'Escape') setNewMethod(null);
                if (e.key === 'Enter' && newMethod.trim()) {
                  if (await run(() => p.onNewMethod(newMethod.trim()))) setNewMethod(null);
                }
              }} />
            <button className="lf-cls-btn" disabled={!newMethod.trim()}
              onClick={async () => { if (await run(() => p.onNewMethod(newMethod.trim()))) setNewMethod(null); }}>{tr('common.create')}</button>
            <button className="lf-cls-btn" onClick={() => setNewMethod(null)}>{tr('common.cancel')}</button>
          </div>
        ) : null}
        {overriding ? (
          <div className="lf-cls-pick" role="listbox" aria-label={tr('classEditor.methodsToOverride')}>
            {overridable.map((o) => (
              <button key={o.name} role="option" aria-selected={false} className="lf-cls-pick-row"
                onClick={async () => { if (await run(() => p.onOverride(o.name))) setOverriding(false); }}>
                {o.name}<span className="lf-cls-from">{tr('classEditor.from', { from: o.from })}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="lf-cls-buttons">
          <button className="lf-cls-btn lf-cls-primary" onClick={() => { setOverriding(false); setNewMethod(''); }}>{tr('classEditor.newMethod')}</button>
          <button className="lf-cls-btn" disabled={!overridable.length} title={overridable.length ? '' : tr('classEditor.noParentMethodLeftTo')}
            onClick={() => { setNewMethod(null); setOverriding((v) => !v); }}>{tr('classEditor.override')}</button>
        </div>
      </section>
    </div>
  );
}
