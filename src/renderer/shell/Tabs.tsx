import { useMirror, type ViewMode } from '../store/mirror';
import { t } from '../i18n';

/** Program tabs along the top, under the macOS traffic lights. The bar is the window's drag region. */
export function Tabs(): JSX.Element {
  const tabs = useMirror((s) => s.tabs);
  const docs = useMirror((s) => s.docs);
  const dirty = useMirror((s) => s.dirty);
  const active = useMirror((s) => s.activeDoc);
  const setActive = useMirror((s) => s.setActive);
  return (
    <div className="lf-tabbar" role="tablist">
      {tabs.map((id) => (
        <div key={id} role="tab" aria-selected={id === active} className={`lf-tab ${id === active ? 'active' : ''}`} onClick={() => setActive(id)}>
          <span className="lf-tab-name">{docs[id]?.name ?? id}</span>
          {dirty[id] ? <span className="lf-tab-dirty" title={t('common.unsavedChanges')}>●</span> : null}
          <button className="lf-tab-close" title={t('common.close')} onClick={(e) => {
            e.stopPropagation();
            void window.lf.doc.close(id).then((r) => !r.ok && useMirror.getState().toast(r.error, 'bad'));
          }}>×</button>
        </div>
      ))}
      <button className="lf-tab-new" title={t('tabs.newProgramCmdN')} onClick={() => void window.lf.doc.create()}>+</button>
    </div>
  );
}

export function SurfaceToggle({ docId }: { docId: string }): JSX.Element {
  const mode = useMirror((s) => s.viewMode[docId] ?? 'diagram');
  const setMode = useMirror((s) => s.setViewMode);
  const opts: [ViewMode, string, string][] = [['panel', t('common.panel'), 'Cmd+E'], ['diagram', t('common.diagram'), 'Cmd+E'], ['split', t('tabs.split'), 'Cmd+Shift+E']];
  return (
    <div className="lf-segmented" role="radiogroup" aria-label={t('common.view')}>
      {opts.map(([m, label, key]) => (
        <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} title={`${label} (${key})`} onClick={() => setMode(docId, m)}>
          {label}
        </button>
      ))}
    </div>
  );
}
