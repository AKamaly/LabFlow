// DocStore: the authoritative open documents, with undo, redo, dirty state and the run lock.
import { applyPatches, enablePatches, produceWithPatches, type Patch } from 'immer';
import { OpError, applyOpDraft } from '../model/apply';
import type { EditOp, ProgramDoc } from '../model/types';

enablePatches();

export type { Patch };

export interface ApplyMeta { label: string; source: 'user' }
export type StoreEvent = { t: 'patches'; docId: string; patches: Patch[] };

interface UndoEntry {
  seq: number;
  patches: Patch[];
  inversePatches: Patch[];
  label: string;
  source: 'user';
}

interface OpenDoc {
  doc: ProgramDoc;
  path: string | null;
  undo: UndoEntry[];
  redo: UndoEntry[];
  savedSeq: number;
  locked: boolean;
}

const LOCKED_MESSAGE = 'Stop the run to edit this program.';

export class DocStore {
  private docs = new Map<string, OpenDoc>();
  private listeners = new Set<(e: StoreEvent) => void>();
  private nextDoc = 0;
  private nextSeq = 0;

  open(doc: ProgramDoc, path: string | null): string {
    const docId = `doc${++this.nextDoc}`;
    this.docs.set(docId, { doc, path, undo: [], redo: [], savedSeq: 0, locked: false });
    return docId;
  }

  close(docId: string): void {
    this.docs.delete(docId);
  }

  /** Ids of every open program, in opening order. */
  ids(): string[] {
    return [...this.docs.keys()];
  }

  get(docId: string): ProgramDoc {
    return this.entry(docId).doc;
  }

  pathOf(docId: string): string | null {
    return this.entry(docId).path;
  }

  setPath(docId: string, path: string): void {
    this.entry(docId).path = path;
  }

  /**
   * Save As names the program after its new file. The name changes with no undo entry (it follows the
   * file, like the path does), and listeners get the patch so every view of the name updates.
   */
  rename(docId: string, name: string): void {
    const e = this.entry(docId);
    if (e.doc.name === name) return;
    const [next, patches] = produceWithPatches(e.doc, (draft) => {
      draft.name = name;
    });
    e.doc = next;
    this.emit({ t: 'patches', docId, patches });
  }

  /** Applies the ops atomically as one undo entry. */
  apply(docId: string, ops: EditOp[], meta: ApplyMeta): void {
    const e = this.entry(docId);
    if (e.locked) throw new OpError(LOCKED_MESSAGE);
    const [next, patches, inversePatches] = produceWithPatches(e.doc, (draft) => {
      for (const op of ops) applyOpDraft(draft, op);
    });
    if (patches.length === 0) return;
    e.doc = next;
    e.undo.push({ seq: ++this.nextSeq, patches, inversePatches, label: meta.label, source: meta.source });
    e.redo = [];
    this.emit({ t: 'patches', docId, patches });
  }

  undo(docId: string): boolean {
    const e = this.entry(docId);
    if (e.locked) throw new OpError(LOCKED_MESSAGE);
    const u = e.undo.pop();
    if (!u) return false;
    e.doc = applyPatches(e.doc, u.inversePatches);
    e.redo.push(u);
    this.emit({ t: 'patches', docId, patches: u.inversePatches });
    return true;
  }

  redo(docId: string): boolean {
    const e = this.entry(docId);
    if (e.locked) throw new OpError(LOCKED_MESSAGE);
    const u = e.redo.pop();
    if (!u) return false;
    e.doc = applyPatches(e.doc, u.patches);
    e.undo.push(u);
    this.emit({ t: 'patches', docId, patches: u.patches });
    return true;
  }

  isDirty(docId: string): boolean {
    const e = this.entry(docId);
    return this.topSeq(e) !== e.savedSeq;
  }

  markSaved(docId: string): void {
    const e = this.entry(docId);
    e.savedSeq = this.topSeq(e);
  }

  /** Marks a doc unsaved with no edit to undo (a recovered copy). The next save clears it. */
  markDirty(docId: string): void {
    this.entry(docId).savedSeq = -1;
  }

  /** True while the program runs: edits are refused. */
  setLocked(docId: string, locked: boolean): void {
    this.entry(docId).locked = locked;
  }

  on(cb: (e: StoreEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private topSeq(e: OpenDoc): number {
    return e.undo.length ? e.undo[e.undo.length - 1].seq : 0;
  }

  private entry(docId: string): OpenDoc {
    const e = this.docs.get(docId);
    if (!e) throw new OpError(`No open program "${docId}".`);
    return e;
  }

  private emit(e: StoreEvent): void {
    for (const cb of this.listeners) cb(e);
  }
}
