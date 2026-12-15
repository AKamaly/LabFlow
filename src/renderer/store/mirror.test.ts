import { describe, expect, it } from 'vitest';
import { produceWithPatches, enablePatches } from 'immer';
import { newProgram } from '../../shared/model/schema';
import { useMirror } from './mirror';

enablePatches();

describe('mirror', () => {
  it('opens a doc as the active tab and applies patches from main', () => {
    const doc = newProgram('A');
    useMirror.getState().applyEvent({ t: 'opened', docId: 'doc1', doc, path: null, dirty: false });
    const [, patches] = produceWithPatches(doc, (d) => {
      d.name = 'B';
    });
    useMirror.getState().applyEvent({ t: 'patches', docId: 'doc1', patches });
    const s = useMirror.getState();
    expect(s.activeDoc).toBe('doc1');
    expect(s.tabs).toEqual(['doc1']);
    expect(s.docs['doc1'].name).toBe('B');
    expect(s.viewMode['doc1']).toBe('diagram');
  });

  it('ui actions open Quick Add and toggle palettes', () => {
    useMirror.getState().ui.openQuickAdd();
    useMirror.getState().ui.togglePalette('node');
    expect(useMirror.getState().ui.quickAddOpen).toBe(true);
    expect(useMirror.getState().ui.palettes).toEqual({ node: true, control: false });
  });

  it('closing the active tab activates its neighbour', () => {
    const m = useMirror.getState();
    m.applyEvent({ t: 'opened', docId: 'doc2', doc: newProgram('C'), path: '/x/c.lfp', dirty: false });
    m.applyEvent({ t: 'closed', docId: 'doc2' });
    expect(useMirror.getState().activeDoc).toBe('doc1');
    expect(useMirror.getState().docs['doc2']).toBeUndefined();
  });
});
