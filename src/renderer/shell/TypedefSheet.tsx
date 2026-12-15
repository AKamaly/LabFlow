// Shell integration 2 (I22): the typedef editor as a sheet. Edits stay local until Apply, which saves the file and
// updates every open program that uses the type.
import { useEffect, useRef, useState } from 'react';
import type { TypeDefDoc } from '../../shared/model/typedef';
import { TypeDefEditor } from '../typedef/TypeDefEditor';
import { useMirror } from '../store/mirror';
import { setSheetEdit, useShellUi } from './shell-ui';
import { t } from '../i18n';

export function TypedefSheet({ path }: { path: string }): JSX.Element | null {
  const [saved, setSaved] = useState<TypeDefDoc | null>(null);
  const [doc, setDoc] = useState<TypeDefDoc | null>(null);
  const close = () => useShellUi.getState().set({ typedef: null });
  useEffect(() => {
    void window.lf.typedef.read(path).then((r) => {
      if (!r.ok) {
        useMirror.getState().toast(r.error, 'bad');
        close();
        return;
      }
      setSaved(r.value);
      setDoc(r.value);
    });
  }, [path]);
  const dirty = !!doc && !!saved && JSON.stringify(doc) !== JSON.stringify(saved);
  // Fix wave (C1): unsaved edits are known to the shell, so switching sheets, closing the window and quitting ask.
  const applyRef = useRef<() => Promise<boolean>>(async () => true);
  useEffect(() => {
    setSheetEdit('typedef', dirty ? { name: path.split('/').pop() ?? path, save: () => applyRef.current() } : null);
  }, [dirty, path]);
  useEffect(() => () => setSheetEdit('typedef', null), []);
  if (!doc || !saved) return null;
  const apply = async (): Promise<boolean> => {
    const r = await window.lf.typedef.apply(path, saved, doc);
    if (!r.ok) {
      useMirror.getState().toast(r.error, 'bad');
      return false;
    }
    setSaved(doc);
    const skipped = r.value.skipped.length ? ' ' + t('typedefSheet.runningProgramSkipped', { count: r.value.skipped.length }) : '';
    useMirror.getState().toast(t('typedefSheet.savedUpdatedOpenProgram', { name: doc.name, count: r.value.updated.length, skipped }));
    return true;
  };
  applyRef.current = apply;
  return (
    <div className="lf-sheet-backdrop">
      <div className="lf-sheet typedef" role="dialog" aria-label={t('typedefSheet.type', { name: doc.name })} data-testid="typedef-sheet">
        <div className="lf-sheet-head">
          <span className="lf-sheet-title">{path.split('/').pop()}</span>
          <span className="lf-grow" />
          <button onClick={close}>{dirty ? t('common.discard') : t('common.close')}</button>
        </div>
        <TypeDefEditor doc={doc} onChange={setDoc} dirty={dirty}
          onApply={() => void apply()} />
      </div>
    </div>
  );
}
