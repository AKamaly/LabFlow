// The renderer's read-only mirror of the documents main owns, plus UI state.
// Docs change only through DocEvents from main; edits go out through window.lf.doc.apply.
import { applyPatches, enablePatches } from 'immer';
import { create } from 'zustand';
import type { CompileSummary, DocEvent } from '../../shared/ipc';
import type { FramePath, ProgramDoc, ProjectDoc } from '../../shared/model/types';

enablePatches();

export type ViewMode = 'panel' | 'diagram' | 'split';
export type BottomTab = 'errors' | 'probes' | 'log';

/** What the user has selected. Diagram ids are node or wire ids within `frame`. */
export type Selection =
  | { kind: 'none' }
  | { kind: 'diagram'; docId: string; items: { frame: FramePath; id: string; type: 'node' | 'wire' }[] }
  | { kind: 'panelItem'; docId: string; ids: string[] };

export interface Toast { id: number; text: string; tone: 'info' | 'bad' }

export interface UiState {
  quickAddOpen: boolean;
  palettes: { node: boolean; control: boolean };
  /** Last pointer position over a diagram, in that frame's coordinates (Quick Add places nodes here). */
  pointer: { docId: string; frame: FramePath; x: number; y: number } | null;
  openQuickAdd(): void;
  closeQuickAdd(): void;
  togglePalette(which: 'node' | 'control'): void;
}

export interface MirrorState {
  docs: Record<string, ProgramDoc>;
  paths: Record<string, string | null>;
  dirty: Record<string, boolean>;
  tabs: string[];
  activeDoc: string | null;
  viewMode: Record<string, ViewMode>;
  selection: Selection;
  /** Which frame each Case or Sequence shows, keyed `<docId>|<frame>|<nodeId>`. */
  visibleFrames: Record<string, string>;
  compile: Record<string, CompileSummary>;
  /** True while a doc runs; the diagram turns read-only. */
  running: Record<string, boolean>;
  /** Latest indicator values per doc. */
  runValues: Record<string, Record<string, unknown>>;
  project: { doc: ProjectDoc; path: string } | null;
  /** `bottomExpanded`: the user opened the Errors dock out while it had nothing to show. */
  docks: { left: boolean; bottom: boolean; inspector: boolean; bottomTab: BottomTab; bottomExpanded: boolean };
  toasts: Toast[];
  ui: UiState;

  applyEvent(e: DocEvent): void;
  setActive(docId: string): void;
  setViewMode(docId: string, mode: ViewMode): void;
  toggleSurface(docId: string): void;
  select(s: Selection): void;
  setVisibleFrame(key: string, frameId: string): void;
  setCompile(docId: string, r: CompileSummary): void;
  setRunning(docId: string, running: boolean): void;
  toggleDock(which: 'left' | 'bottom' | 'inspector', open?: boolean): void;
  showBottom(tab: BottomTab): void;
  setBottomExpanded(expanded: boolean): void;
  toast(text: string, tone?: Toast['tone']): void;
  dismissToast(id: number): void;
}

let toastSeq = 0;

function omit<T>(rec: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = rec;
  return rest;
}

export const useMirror = create<MirrorState>()((set, get) => ({
  docs: {},
  paths: {},
  dirty: {},
  tabs: [],
  activeDoc: null,
  viewMode: {},
  selection: { kind: 'none' },
  visibleFrames: {},
  compile: {},
  running: {},
  runValues: {},
  project: null,
  docks: { left: true, bottom: true, inspector: false, bottomTab: 'errors', bottomExpanded: false },
  toasts: [],
  ui: {
    quickAddOpen: false,
    palettes: { node: false, control: false },
    pointer: null,
    openQuickAdd: () => set((s) => ({ ui: { ...s.ui, quickAddOpen: true } })),
    closeQuickAdd: () => set((s) => ({ ui: { ...s.ui, quickAddOpen: false } })),
    togglePalette: (which) =>
      set((s) => ({ ui: { ...s.ui, palettes: { ...s.ui.palettes, [which]: !s.ui.palettes[which] } } })),
  },

  applyEvent: (e) => {
    switch (e.t) {
      case 'opened':
        set((s) => {
          const tabs = e.replaces ? s.tabs.map((t) => (t === e.replaces ? e.docId : t)) : s.tabs.includes(e.docId) ? s.tabs : [...s.tabs, e.docId];
          let st: Partial<MirrorState> = {
            docs: { ...(e.replaces ? omit(s.docs, e.replaces) : s.docs), [e.docId]: e.doc },
            paths: { ...s.paths, [e.docId]: e.path },
            dirty: { ...s.dirty, [e.docId]: e.dirty },
            viewMode: { ...s.viewMode, [e.docId]: (e.replaces && s.viewMode[e.replaces]) || 'diagram' },
            tabs,
            activeDoc: e.docId,
          };
          if (e.replaces && s.selection.kind !== 'none') st = { ...st, selection: { kind: 'none' } };
          return st;
        });
        return;
      case 'patches':
        set((s) => {
          const doc = s.docs[e.docId];
          if (!doc) return {};
          return { docs: { ...s.docs, [e.docId]: applyPatches(doc, e.patches) } };
        });
        return;
      case 'dirty':
        set((s) => ({ dirty: { ...s.dirty, [e.docId]: e.dirty } }));
        return;
      case 'saved':
        set((s) => ({ paths: { ...s.paths, [e.docId]: e.path } }));
        return;
      case 'closed':
        set((s) => {
          const tabs = s.tabs.filter((t) => t !== e.docId);
          const i = s.tabs.indexOf(e.docId);
          const activeDoc = s.activeDoc === e.docId ? (tabs[Math.min(i, tabs.length - 1)] ?? null) : s.activeDoc;
          const selection = 'docId' in s.selection && s.selection.docId === e.docId ? { kind: 'none' as const } : s.selection;
          return {
            docs: omit(s.docs, e.docId), paths: omit(s.paths, e.docId), dirty: omit(s.dirty, e.docId),
            viewMode: omit(s.viewMode, e.docId), compile: omit(s.compile, e.docId), tabs, activeDoc, selection,
          };
        });
        return;
      case 'project':
        set({ project: e.project && e.path ? { doc: e.project, path: e.path } : null });
        return;
    }
  },
  setActive: (docId) => set({ activeDoc: docId }),
  setViewMode: (docId, mode) => set((s) => ({ viewMode: { ...s.viewMode, [docId]: mode } })),
  toggleSurface: (docId) =>
    set((s) => ({ viewMode: { ...s.viewMode, [docId]: s.viewMode[docId] === 'diagram' ? 'panel' : 'diagram' } })),
  select: (selection) => set({ selection }),
  setVisibleFrame: (key, frameId) => set((s) => ({ visibleFrames: { ...s.visibleFrames, [key]: frameId } })),
  setCompile: (docId, r) => set((s) => ({ compile: { ...s.compile, [docId]: r } })),
  setRunning: (docId, running) => set((s) => ({ running: { ...s.running, [docId]: running } })),
  toggleDock: (which, open) =>
    set((s) => {
      const next = open ?? !s.docks[which];
      return { docks: { ...s.docks, [which]: next } };
    }),
  showBottom: (tab) => set((s) => ({ docks: { ...s.docks, bottom: true, bottomTab: tab } })),
  setBottomExpanded: (expanded) => set((s) => ({ docks: { ...s.docks, bottom: true, bottomExpanded: expanded } })),
  toast: (text, tone = 'info') => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts, { id, text, tone }] }));
    setTimeout(() => get().dismissToast(id), 5000);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

/** Applies ops to the active (or given) doc through main, and toasts the error if main refuses. */
export async function applyOps(docId: string, ops: import('../../shared/model/types').EditOp[], label: string): Promise<boolean> {
  if (!ops.length) return true;
  const r = await window.lf.doc.apply(docId, ops, label);
  if (!r.ok) useMirror.getState().toast(r.error, 'bad');
  return r.ok;
}

/** Key for visibleFrames. */
export function frameKey(docId: string, frame: FramePath, nodeId: string): string {
  return `${docId}|${frame}|${nodeId}`;
}
