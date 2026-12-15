// Fix wave (renderer): C1 (dirty sheets ask before close and quit) and I11 (Create Subprogram from Selection).
import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ ipcMain: { on: () => undefined, handle: () => undefined }, dialog: {} }));
import type { ShellEvent } from '../shared/ipc';
import { DocStore } from '../shared/store/doc-store';
import { F64, I32, ProgramBuilder, fakeRegistry } from '../engine/test-fixtures';
import type { ProgramDoc } from '../shared/model/types';
import { docKey, makeDocResolver } from './run-docs';
import { sheetGuard, subprogramService } from './renderer-shell';

describe('sheetGuard (C1)', () => {
  it('asks nothing when no sheet is dirty', async () => {
    const sent: ShellEvent[] = [];
    const g = sheetGuard({ send: (e) => (sent.push(e), true) });
    expect(await g.ask()).toBe(true);
    expect(sent).toEqual([]);
  });

  it('asks the renderer when a sheet is dirty, and Cancel stops the close', async () => {
    const sent: ShellEvent[] = [];
    const g = sheetGuard({ send: (e) => (sent.push(e), true) });
    g.setDirty(true);
    const p = g.ask();
    expect(sent).toEqual([{ t: 'closeSheet', reqId: 's1' }]);
    g.answered('s1', false);
    expect(await p).toBe(false);
    expect(g.isDirty()).toBe(true);
    const q = g.ask();
    g.answered('s2', true);
    expect(await q).toBe(true);
    expect(g.isDirty()).toBe(false);
  });

  it('does not hang when the window is gone or the renderer reloads', async () => {
    const g = sheetGuard({ send: () => false });
    g.setDirty(true);
    expect(await g.ask()).toBe(true);
    const h = sheetGuard({ send: () => true });
    h.setDirty(true);
    const p = h.ask();
    h.reset();
    expect(await p).toBe(true);
  });
});

/** r = x * y + x */
const mainDoc = (): ProgramDoc => new ProgramBuilder('Main')
  .control('x', F64, 3, { x: 0, y: 0 }).control('y', I32, 4, { x: 0, y: 60 })
  .node('mul', 'num.mul', {}, 100, 20).node('add', 'num.add', {}, 200, 20).indicator('r', F64, { x: 300, y: 20 })
  .wire('x.value', 'mul.a').wire('y.value', 'mul.b').wire('mul.result', 'add.a').wire('x.value', 'add.b')
  .wire('add.result', 'r.value').doc;

function shell(path: string | null) {
  const store = new DocStore();
  const registry = fakeRegistry();
  const docId = store.open(mainDoc(), path);
  const opened: { doc: ProgramDoc; path: string }[] = [];
  const keyOf = (id: string) => docKey(id, store.pathOf(id));
  const ctx = {
    store, registry, keyOf,
    resolver: () => makeDocResolver(new Map(store.ids().map((id) => [keyOf(id), store.get(id)])), () => undefined),
    project: () => null,
    openIds: () => store.ids(),
    openRecovered: (doc: ProgramDoc, p: string) => (opened.push({ doc, path: p }), store.open(doc, p)),
  };
  return { store, docId, opened, make: subprogramService(ctx as never, () => false) };
}

describe('subprogramService (I11)', () => {
  it('replaces the selection with a call in one undo step and opens the new program beside the caller', () => {
    const { store, docId, opened, make } = shell('/w/main.lfp');
    const r = make(docId, '', ['mul', 'add'], 'Calc');
    expect(r.path).toBe('/w/Calc.lfp');
    expect(opened).toHaveLength(1);
    expect(opened[0].doc.connector.inputs).toHaveLength(2);
    const nodes = store.get(docId).diagram.nodes.map((n) => n.kind);
    expect(nodes).not.toContain('num.mul');
    expect(nodes).toContain('sub');
    store.undo(docId);
    expect(store.get(docId).diagram.nodes.map((n) => n.kind)).toContain('num.mul');
  });

  it('refuses an unsaved caller, an empty name and a name already taken', () => {
    const u = shell(null);
    expect(() => u.make(u.docId, '', ['mul'], 'Calc')).toThrow(/Save this program first/);
    const s = shell('/w/main.lfp');
    expect(() => s.make(s.docId, '', ['mul'], '  ')).toThrow(/Name the subprogram/);
    s.make(s.docId, '', ['mul'], 'Calc');
    expect(() => s.make(s.docId, '', ['add'], 'Calc')).toThrow(/Calc\.lfp already exists/);
  });
});
