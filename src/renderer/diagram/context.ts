// What diagram views need from their editor: the doc, the edit path, menus and frame switching.
import { createContext, useContext } from 'react';
import type { EditOp, FramePath, ProgramDoc } from '../../shared/model/types';

export interface MenuItem { label: string; onClick?: () => void; disabled?: boolean; checked?: boolean; separator?: boolean }

export interface DiagramCtx {
  docId: string;
  doc(): ProgramDoc;
  readOnly: boolean;
  apply(ops: EditOp[], label: string): Promise<boolean>;
  openMenu(e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }, items: MenuItem[]): void;
  setVisibleFrame(frame: FramePath, nodeId: string, frameId: string): void;
}

export const DiagramContext = createContext<DiagramCtx | null>(null);

export function useDiagram(): DiagramCtx {
  const c = useContext(DiagramContext);
  if (!c) throw new Error('Diagram views need a DiagramContext.');
  return c;
}

type BusEvent = 'zoomIn' | 'zoomOut' | 'zoomFit' | 'duplicate' | 'selectAll' | 'cleanUp';
const listeners = new Set<(e: BusEvent) => void>();

/** Menu commands that act on the visible diagram. */
export const diagramBus = {
  emit(e: BusEvent): void {
    for (const l of listeners) l(e);
  },
  on(l: (e: BusEvent) => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

// Shell integration (I1): after a Quick Add or palette pick, the diagram selects the new node, so the next pick
// connects to it.
const selectListeners = new Set<(docId: string, items: { frame: FramePath; id: string }[]) => void>();
export const diagramSelect = {
  emit(docId: string, items: { frame: FramePath; id: string }[]): void {
    for (const l of selectListeners) l(docId, items);
  },
  on(l: (docId: string, items: { frame: FramePath; id: string }[]) => void): () => void {
    selectListeners.add(l);
    return () => selectListeners.delete(l);
  },
};

// Enter on a selected constant edits it, as a double-click does. The view with that flow id listens.
const editListeners = new Set<(docId: string, flowId: string) => void>();
export const diagramEdit = {
  emit(docId: string, flowId: string): void {
    for (const l of editListeners) l(docId, flowId);
  },
  on(l: (docId: string, flowId: string) => void): () => void {
    editListeners.add(l);
    return () => editListeners.delete(l);
  },
};
