// Fix wave (renderer): keys, dialogs and fields follow the window the user is in (I1, I2, I4, I12, I14, I15).
import { afterEach, describe, expect, it } from 'vitest';
import { classicFrameName } from '../../shared/classic';
import { useClassic } from '../classic/store';
import {
  commitFocusedField, dialogHost, diagramOwnsKeys, focusedDocument, panelKeyBelongsToField, portalHost, registerRealm, unregisterRealm,
} from './realms';

/** A stand-in element: tag name, optional contenteditable, and the class names of itself and its ancestors. */
function el(tagName: string, classes: string[] = [], editable = false) {
  let blurred = 0;
  return {
    tagName, isContentEditable: editable,
    closest: (sel: string) => (classes.includes(sel.replace(/^\./, '')) ? {} : null),
    blur: () => void blurred++,
    get blurred() { return blurred; },
  };
}
const inside = (...els: unknown[]) => ({ contains: (n: unknown) => els.includes(n) });

afterEach(() => {
  delete (globalThis as { document?: unknown }).document;
  useClassic.setState({ layout: 'labflow' as never, focused: null });
  unregisterRealm(classicFrameName('d1', 'diagram'));
  unregisterRealm(classicFrameName('d1', 'panel'));
});

describe('diagramOwnsKeys (I1, I2)', () => {
  const canvas = el('DIV');
  const node = el('DIV');
  const field = el('INPUT');
  const root = inside(canvas, node, field);
  it('acts only when focus is inside this canvas', () => {
    expect(diagramOwnsKeys(root, node as never, false)).toBe(true);
    expect(diagramOwnsKeys(root, el('BODY') as never, false)).toBe(false);   // focus in the sidebar or Find
    expect(diagramOwnsKeys(root, null, false)).toBe(false);
    expect(diagramOwnsKeys(null, node as never, false)).toBe(false);
  });
  it('never in a text field, and never while text is selected', () => {
    expect(diagramOwnsKeys(root, field as never, false)).toBe(false);
    expect(diagramOwnsKeys(root, el('DIV', [], true) as never, false)).toBe(false);
    expect(diagramOwnsKeys(root, node as never, true)).toBe(false);
  });
});

describe('panelKeyBelongsToField (I4)', () => {
  it('leaves Backspace in a Text Area, a field or a control body to the control', () => {
    expect(panelKeyBelongsToField(el('TEXTAREA') as never)).toBe(true);
    expect(panelKeyBelongsToField(el('INPUT') as never)).toBe(true);
    expect(panelKeyBelongsToField(el('DIV', ['lf-item-body']) as never)).toBe(true);
    expect(panelKeyBelongsToField(el('DIV', ['lf-panel']) as never)).toBe(false);
    expect(panelKeyBelongsToField(null)).toBe(false);
  });
});

describe('dialogHost (I15)', () => {
  const open = (names: string[]) => (n: string) => names.includes(n);
  const panel = classicFrameName('d1', 'panel');
  const diagram = classicFrameName('d1', 'diagram');
  it('shows a run dialog in the window the user is in, else the program panel window, else the main window', () => {
    expect(dialogHost('d1', { docId: 'd1', surface: 'diagram' }, open([panel, diagram]))).toEqual({ docId: 'd1', surface: 'diagram' });
    expect(dialogHost('d1', { docId: 'd2', surface: 'diagram' }, open([panel, diagram]))).toEqual({ docId: 'd1', surface: 'panel' });
    expect(dialogHost('d1', null, open([diagram]))).toEqual({ docId: 'd1', surface: 'diagram' });
    expect(dialogHost('d1', null, open([]))).toBeNull();
    expect(dialogHost(undefined, null, open([panel]))).toBeNull();
  });
});

describe('portalHost (I14)', () => {
  it('uses the body of the anchor window, not the opener', () => {
    const body = { id: 'classic body' } as never;
    expect(portalHost({ ownerDocument: { body } })).toBe(body);
    expect(portalHost(null)).toBeNull();
  });
});

describe('focus follows the Classic window (I12, I13)', () => {
  it('focusedDocument is the focused Classic window document, and commitFocusedField blurs a control field there', () => {
    const typing = el('INPUT', ['lf-item']);
    const classicDoc = { activeElement: typing };
    const mainDoc = { activeElement: el('BODY') };
    (globalThis as { document?: unknown }).document = mainDoc;
    registerRealm(classicFrameName('d1', 'panel'), { closed: false, document: classicDoc } as never);
    expect(focusedDocument()).toBe(mainDoc);
    useClassic.setState({ layout: 'classic', focused: { docId: 'd1', surface: 'panel' } });
    expect(focusedDocument()).toBe(classicDoc);
    commitFocusedField();
    expect(typing.blurred).toBe(1);
  });
  it('does not blur a field outside a panel control (Find, a search field)', () => {
    const find = el('INPUT', ['lf-find']);
    (globalThis as { document?: unknown }).document = { activeElement: find };
    commitFocusedField();
    expect(find.blurred).toBe(0);
  });
});
