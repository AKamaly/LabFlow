// Shell integration 2: which shell windows are open (Find, Instruments, Analyzer, Tests, Packs, typedef editor).
// Kept out of the mirror so the mirror's ui slice stays as other lanes left it.
import { create } from 'zustand';
import { isWinAbsPath, resolvePath } from '../../shared/model/paths';
import { focusedRealmName } from './realms';
import { t } from '../i18n';

export type BottomPanel = 'analyzer' | 'tests' | null;

/** Fix wave (C1): the sheets that keep unsaved edits outside main's DocStore. */
export type SheetKind = 'class' | 'typedef';
/** A sheet with unsaved edits: its file name and how to save it (resolves false when saving failed). */
export interface SheetEdit { name: string; save(): Promise<boolean> }

/** Fix wave: a question asked inside the app (Save / Don't Save / Cancel, a name). */
export interface ShellPrompt {
  id: number;
  title: string;
  detail?: string;
  /** In order; `primary` answers Enter, `cancelId` answers Escape. */
  buttons: { id: string; label: string; primary?: boolean }[];
  cancelId: string;
  /** A text field, for prompts that ask for a name. */
  input?: { label: string; value: string };
  /** The Classic window that had focus when it was asked (its frame name), or null for the main window. */
  where: string | null;
  resolve(answer: { button: string; text: string }): void;
}

export interface ShellUi {
  find: boolean;
  instruments: boolean;
  packs: boolean;
  /** Analyzer or Test Explorer, shown in a sheet over the canvas. */
  panel: BottomPanel;
  /** The typedef being edited: its path (null while unsaved). */
  typedef: { path: string | null } | null;
  /** Shell integration 3: the class file open in the Class Editor (absolute path). */
  classFile: string | null;
  /** Settings (LabVIEW bridge tokens), File > New from Template, Tools > Build Packed Library. */
  settings: boolean;
  templates: boolean;
  buildLibrary: boolean;
  /** Bumps when classes or libraries change, so the project tree reads them again. */
  treeVersion: number;
  /** Fix wave (C1): sheets with unsaved edits. Main hears whether any is dirty, for its close and quit prompts. */
  sheetEdits: Partial<Record<SheetKind, SheetEdit>>;
  /** Fix wave: the in-app question showing now. */
  prompt: ShellPrompt | null;
  /** Tools > Build Application and Help > Keyboard Shortcuts. */
  buildApp: boolean;
  shortcuts: boolean;
  set(patch: Partial<Omit<ShellUi, 'set'>>): void;
}

export const useShellUi = create<ShellUi>()((set) => ({
  find: false, instruments: false, packs: false, panel: null, typedef: null,
  classFile: null, settings: false, templates: false, buildLibrary: false, treeVersion: 0, sheetEdits: {}, prompt: null,
  buildApp: false, shortcuts: false,
  set: (patch) => set(patch),
}));

let promptSeq = 0;

/** Shows an in-app question and resolves the button picked (and the text field, if any). One at a time. */
export function askPrompt(p: Omit<ShellPrompt, 'id' | 'where' | 'resolve'>): Promise<{ button: string; text: string }> {
  const prev = useShellUi.getState().prompt;
  prev?.resolve({ button: prev.cancelId, text: '' });
  return new Promise((resolve) => {
    const id = ++promptSeq;
    useShellUi.getState().set({
      prompt: {
        ...p, id, where: focusedRealmName(),
        resolve: (a) => {
          if (useShellUi.getState().prompt?.id === id) useShellUi.getState().set({ prompt: null });
          resolve(a);
        },
      },
    });
  });
}

/** A sheet says whether it has unsaved edits (null when clean or closed). */
export function setSheetEdit(kind: SheetKind, edit: SheetEdit | null): void {
  const cur = useShellUi.getState().sheetEdits;
  if (!edit && !cur[kind]) return;
  const next = { ...cur };
  if (edit) next[kind] = edit;
  else delete next[kind];
  useShellUi.getState().set({ sheetEdits: next });
}

export const saveChangesButtons = (): ShellPrompt['buttons'] => [
  { id: 'save', label: t('dialog.save'), primary: true }, { id: 'discard', label: t('dialog.dontSave') }, { id: 'cancel', label: t('common.cancel') },
];

/**
 * Before a sheet is replaced or closed by something other than its own buttons: Save / Don't Save / Cancel when it
 * has unsaved edits. Resolves false on Cancel, or when Save fails.
 */
export async function confirmSheetLeave(kind: SheetKind): Promise<boolean> {
  const edit = useShellUi.getState().sheetEdits[kind];
  if (!edit) return true;
  const a = await askPrompt({
    title: t('dialog.saveChangesBeforeClosing', { name: edit.name }), detail: t('dialog.changesLostIfNotSaved'),
    buttons: saveChangesButtons(), cancelId: 'cancel',
  });
  if (a.button === 'cancel') return false;
  if (a.button === 'save' && !(await edit.save())) return false;
  setSheetEdit(kind, null);
  return true;
}

/** Opens a class or typedef in its sheet, asking first when another file's sheet has unsaved edits. */
export async function openSheet(patch: { classFile: string } | { typedef: { path: string | null } }): Promise<boolean> {
  const s = useShellUi.getState();
  if ('classFile' in patch) {
    if (s.classFile && s.classFile !== patch.classFile && !(await confirmSheetLeave('class'))) return false;
    useShellUi.getState().set({ classFile: patch.classFile });
    return true;
  }
  if (s.typedef?.path && s.typedef.path !== patch.typedef.path && !(await confirmSheetLeave('typedef'))) return false;
  useShellUi.getState().set({ typedef: patch.typedef });
  return true;
}

/** Main is closing the window or quitting: answer every dirty sheet; true when all are saved or discarded. */
export async function closeDirtySheets(): Promise<boolean> {
  for (const kind of ['class', 'typedef'] as const) {
    if (!useShellUi.getState().sheetEdits[kind]) continue;
    if (!(await confirmSheetLeave(kind))) return false;
    useShellUi.getState().set(kind === 'class' ? { classFile: null } : { typedef: null });
  }
  return true;
}

/**
 * Joins a project-relative path onto a folder and folds `.` and `..`, like main's path.resolve. A Windows folder
 * ('C:\\proj') resolves as Windows does (src/shared/model/paths.ts), so the result matches main's own paths.
 */
export function joinPath(dir: string, rel: string): string {
  if (isWinAbsPath(dir) || isWinAbsPath(rel)) return resolvePath(dir, rel);
  if (rel.startsWith('/')) return rel;
  const out: string[] = [];
  for (const part of `${dir}/${rel}`.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return `/${out.join('/')}`;
}
