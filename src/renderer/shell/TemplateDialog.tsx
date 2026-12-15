// Shell integration 3: File > New from Template…. Pick a template, fill its parameters and a folder; main
// copies it, opens the project and its main program.
import { useEffect, useState } from 'react';
import type { TemplateSummary } from '../../shared/ipc';
import { useMirror } from '../store/mirror';
import { useShellUi } from './shell-ui';
import './shell3.css';
import { t as tr } from '../i18n';

/** The folder a project named `name` gets inside `base`: the name, cleaned for a file system. */
export function projectFolder(base: string, name: string): string {
  const clean = name.replace(/[^\w .-]/g, '').trim() || 'Project';
  return `${base.replace(/\/+$/, '')}/${clean}`;
}

export function TemplateDialog(): JSX.Element {
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [picked, setPicked] = useState<string>('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [base, setBase] = useState('');
  const [folder, setFolder] = useState<string | null>(null);   // null: follows the project name
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const close = () => useShellUi.getState().set({ templates: false });
  useEffect(() => {
    void window.lf.templates.defaultDir().then(setBase);
    void window.lf.templates.list().then((r) => {
      if (!r.ok) {
        setError(r.error);
        setTemplates([]);
        return;
      }
      setTemplates(r.value);
      if (r.value[0]) choose(r.value[0]);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const choose = (t: TemplateSummary) => {
    setPicked(t.id);
    setValues(Object.fromEntries(t.params.map((p) => [p.key, p.default])));
    setError('');
  };
  const t = templates?.find((x) => x.id === picked);
  const target = folder ?? (base ? projectFolder(base, values['name'] ?? t?.name ?? 'Project') : '');
  const create = async () => {
    if (!t) return;
    setBusy(true);
    const r = await window.lf.templates.create(t.id, target, values);
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    close();
    useMirror.getState().toast(tr('templateDialog.createdFrom', { project: r.value.projectPath.split('/').pop(), name: t.name }));
  };
  return (
    <div className="lf-modal-backdrop">
      <div className="lf-modal wide lf-tpl" role="dialog" aria-label={tr('templateDialog.newFromTemplate')} data-testid="template-dialog">
        <div className="lf-modal-title">{tr('templateDialog.newFromTemplate')}</div>
        {templates === null ? <div className="lf-tpl-note">{tr('templateDialog.loadingTemplates')}</div> : null}
        <ul className="lf-tpl-list" role="listbox" aria-label={tr('templateDialog.templates')}>
          {(templates ?? []).map((x) => (
            <li key={x.id} role="option" aria-selected={x.id === picked} className={x.id === picked ? 'on' : ''} onClick={() => choose(x)}
              data-testid={`template-${x.id}`}>
              <span className="lf-tpl-name">{x.name}</span>
              <span className="lf-tpl-desc">{x.description}</span>
            </li>
          ))}
        </ul>
        {t ? (
          <div className="lf-tpl-fields">
            {t.params.map((p) => (
              <label key={p.key}>
                <span>{p.label}</span>
                <input value={values[p.key] ?? ''} aria-label={p.label} spellCheck={false}
                  onChange={(e) => setValues({ ...values, [p.key]: e.target.value })} />
              </label>
            ))}
            <label>
              <span>{tr('templateDialog.folder')}</span>
              <span className="lf-tpl-folder">
                <input value={target} aria-label={tr('templateDialog.folder')} spellCheck={false} onChange={(e) => setFolder(e.target.value)} />
                <button type="button" onClick={() => void window.lf.dialog.file('folder', tr('templateDialog.chooseWhereTheProjectGoes')).then((p) => {
                  if (p) setFolder(projectFolder(p, values['name'] ?? t.name));
                })}>{tr('templateDialog.choose')}</button>
              </span>
            </label>
          </div>
        ) : null}
        {error ? <div className="lf-tpl-error" role="alert">{error}</div> : null}
        <div className="lf-modal-buttons">
          <button onClick={close}>{tr('common.cancel')}</button>
          <button className="primary" disabled={!t || !target || busy} onClick={() => void create()}>{tr('common.create')}</button>
        </div>
      </div>
    </div>
  );
}
