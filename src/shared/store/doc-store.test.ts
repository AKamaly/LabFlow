import { beforeEach, describe, expect, it } from 'vitest';
import { OpError } from '../model/apply';
import { baseDoc, node } from '../model/test-fixtures';
import type { EditOp } from '../model/types';
import { DocStore, type StoreEvent } from './doc-store';

const addA: EditOp = { op: 'addNode', frame: '', node: node('a', 'num.add', 10, 10) };
const addB: EditOp = { op: 'addNode', frame: '', node: node('b', 'num.add', 20, 20) };
const addC: EditOp = { op: 'addNode', frame: '', node: node('c', 'num.add', 30, 30) };

let s: DocStore;
let id: string;
let events: StoreEvent[];

beforeEach(() => {
  s = new DocStore();
  id = s.open(baseDoc(), '/p/a.lfp');
  events = [];
  s.on((e) => events.push(e));
});

const ids = () => s.get(id).diagram.nodes.map((n) => n.id);

describe('DocStore', () => {
  it('undo/redo restore exact docs', () => {
    const d0 = structuredClone(s.get(id));
    s.apply(id, [addA, addB], { label: 'Add A and B', source: 'user' });
    const d1 = structuredClone(s.get(id));
    s.apply(id, [{ op: 'moveNodes', frame: '', moves: [{ id: 'a', x: 99, y: 99 }] }], { label: 'Move', source: 'user' });
    const d2 = structuredClone(s.get(id));
    expect(s.undo(id)).toBe(true);
    expect(s.get(id)).toEqual(d1);
    expect(s.undo(id)).toBe(true);
    expect(s.get(id)).toEqual(d0);
    expect(s.undo(id)).toBe(false);
    expect(s.redo(id)).toBe(true);
    expect(s.redo(id)).toBe(true);
    expect(s.get(id)).toEqual(d2);
    expect(s.redo(id)).toBe(false);
  });
  it('apply on a locked doc throws the run message', () => {
    s.setLocked(id, true);
    expect(() => s.apply(id, [addA], { label: 'Add A', source: 'user' })).toThrow(new OpError('Stop the run to edit this program.'));
    expect(ids()).toEqual(['n1', 'n2', 'n5']);
    s.setLocked(id, false);
    s.apply(id, [addA], { label: 'Add A', source: 'user' });
    expect(ids()).toContain('a');
  });
  it('dirty tracks saves and undo past the save point', () => {
    expect(s.isDirty(id)).toBe(false);
    s.apply(id, [addA], { label: 'Add A', source: 'user' });
    expect(s.isDirty(id)).toBe(true);
    s.markSaved(id);
    expect(s.isDirty(id)).toBe(false);
    s.undo(id);
    expect(s.isDirty(id)).toBe(true);
    s.redo(id);
    expect(s.isDirty(id)).toBe(false);
    s.undo(id);
    s.apply(id, [addB], { label: 'Add B', source: 'user' });
    expect(s.isDirty(id)).toBe(true);
    s.undo(id);
    expect(s.isDirty(id)).toBe(true);
  });

  // Extra coverage beyond the brief.
  it('a failing op leaves the doc and the undo stack unchanged', () => {
    s.apply(id, [addA], { label: 'Add A', source: 'user' });
    const before = s.get(id);
    expect(() => s.apply(id, [addC, { op: 'deleteItems', frame: '', ids: ['ghost'] }], { label: 'Bad', source: 'user' })).toThrow(OpError);
    expect(s.get(id)).toBe(before);
    s.undo(id);
    expect(ids()).toEqual(['n1', 'n2', 'n5']);
  });
  it('emits patches for apply, undo and redo, and a new apply clears redo', () => {
    s.apply(id, [addA], { label: 'Add A', source: 'user' });
    s.undo(id);
    expect(events.filter((e) => e.t === 'patches')).toHaveLength(2);
    s.apply(id, [addB], { label: 'Add B', source: 'user' });
    expect(s.redo(id)).toBe(false);
    const p = events.at(-1)!;
    expect(p).toMatchObject({ t: 'patches', docId: id });
    expect((p as Extract<StoreEvent, { t: 'patches' }>).patches[0]).toMatchObject({ op: 'add', path: ['diagram', 'nodes', 3] });
  });
  it('tracks paths, unsubscribes and closes', () => {
    expect(s.pathOf(id)).toBe('/p/a.lfp');
    s.setPath(id, '/p/b.lfp');
    expect(s.pathOf(id)).toBe('/p/b.lfp');
    const off = s.on(() => { throw new Error('should not be called'); });
    off();
    s.apply(id, [addA], { label: 'Add A', source: 'user' });
    const other = s.open(baseDoc(), null);
    expect(other).not.toBe(id);
    expect(s.pathOf(other)).toBeNull();
    s.close(id);
    expect(() => s.get(id)).toThrow();
  });
});

describe('markDirty (recovered docs)', () => {
  it('a recovered doc is dirty until saved', () => {
    const st = new DocStore();
    const d = st.open(baseDoc(), '/a.lfp');
    expect(st.isDirty(d)).toBe(false);
    st.markDirty(d);
    expect(st.isDirty(d)).toBe(true);
    st.markSaved(d);
    expect(st.isDirty(d)).toBe(false);
  });

  it('rename (Save As) changes the name with no undo entry, keeps dirty state and emits the patch', () => {
    s.apply(id, [addA], { label: 'add', source: 'user' });
    s.markSaved(id);
    s.rename(id, 'my-first');
    expect(s.get(id).name).toBe('my-first');
    expect(s.isDirty(id)).toBe(false);
    expect(events.at(-1)).toMatchObject({ t: 'patches', docId: id, patches: [{ op: 'replace', path: ['name'], value: 'my-first' }] });
    expect(s.undo(id)).toBe(true);
    expect(s.get(id).name).toBe('my-first');
    const n = events.length;
    s.rename(id, 'my-first');
    expect(events.length).toBe(n);
  });
});
