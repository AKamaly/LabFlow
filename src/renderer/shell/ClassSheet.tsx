// Shell integration 3: a class file in the Class Editor, as a sheet over the canvas. Field and method edits
// stay local until Save; New Method and Override… write the method program in main, save the class, and open the
// method's diagram in a tab (the sheet closes so the diagram is in front; opening a method keeps it open while there
// are unsaved edits).
import { useEffect, useRef, useState } from 'react';
import { methodPath, type ClassDoc } from '../../shared/model/classdoc';
import { useMirror } from '../store/mirror';
import { ClassEditor } from './ClassEditor';
import { setSheetEdit, useShellUi } from './shell-ui';
import './shell3.css';
import { t as tr } from '../i18n';

export function ClassSheet({ path }: { path: string }): JSX.Element | null {
  const [saved, setSaved] = useState<ClassDoc | null>(null);
  const [doc, setDoc] = useState<ClassDoc | null>(null);
  const [ancestors, setAncestors] = useState<ClassDoc[]>([]);
  const toast = (t: string, tone?: 'bad') => useMirror.getState().toast(t, tone);
  const close = () => useShellUi.getState().set({ classFile: null });
  const treeChanged = () => useShellUi.getState().set({ treeVersion: useShellUi.getState().treeVersion + 1 });
  useEffect(() => {
    void window.lf.classes.read(path).then((r) => {
      if (!r.ok) {
        toast(r.error, 'bad');
        close();
        return;
      }
      setSaved(r.value.doc);
      setDoc(r.value.doc);
      setAncestors(r.value.ancestors);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);
  const dirty = !!doc && !!saved && JSON.stringify(doc) !== JSON.stringify(saved);
  // Fix wave (C1): unsaved edits are known to the shell, so switching sheets, closing the window and quitting ask.
  const saveRef = useRef<() => Promise<boolean>>(async () => true);
  useEffect(() => {
    setSheetEdit('class', dirty ? { name: path.split('/').pop() ?? path, save: () => saveRef.current() } : null);
  }, [dirty, path]);
  useEffect(() => () => setSheetEdit('class', null), []);
  if (!doc || !saved) return null;
  const openProgram = async (abs: string) => {
    const r = await window.lf.doc.open(abs);
    if (!r.ok) toast(r.error, 'bad');
  };
  const addMethod = async (name: string, override: boolean) => {
    const r = await window.lf.classes.newMethod(path, doc, name, override);
    if (!r.ok) throw new Error(r.error);
    setDoc(r.value.doc);
    setSaved(r.value.doc);
    treeChanged();
    await openProgram(r.value.methodPath);
    close();   // the class is saved; the method's diagram is in front
  };
  const save = async (): Promise<boolean> => {
    const r = await window.lf.classes.save(path, doc);
    if (!r.ok) {
      toast(r.error, 'bad');
      return false;
    }
    setSaved(doc);
    treeChanged();
    toast(tr('classSheet.saved', { name: doc.name }));
    return true;
  };
  saveRef.current = save;
  return (
    <div className="lf-sheet-backdrop">
      <div className="lf-sheet lf-class-sheet" role="dialog" aria-label={tr('common.class', { name: doc.name })} data-testid="class-sheet">
        <div className="lf-sheet-head">
          <span className="lf-sheet-title">{path.split('/').pop()}</span>
          <span className="lf-grow" />
          <button onClick={() => void save()} disabled={!dirty}>{tr('classSheet.save')}</button>
          <button onClick={close}>{dirty ? tr('common.discard') : tr('common.close')}</button>
        </div>
        <div className="lf-class-sheet-body">
          <ClassEditor doc={doc} path={path} ancestors={ancestors} onChange={setDoc}
            onOpenMethod={(m) => void openProgram(methodPath(path, m)).then(() => !dirty && close())}
            onNewMethod={(name) => addMethod(name, false)}
            onOverride={(name) => addMethod(name, true)} />
        </div>
      </div>
    </div>
  );
}
