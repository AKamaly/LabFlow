import { describe, expect, it } from 'vitest';
import { classicFrameName } from '../../shared/classic';
import { openProgramWindows } from '../../renderer/classic/windows';
import { ClassicWindows, initialBounds, tileBounds, type ClassicWin } from './windows';

class FakeWin implements ClassicWin {
  static seq = 0;
  readonly id = ++FakeWin.seq;
  visible = true;
  focused = false;
  destroyed = false;
  bounds = { x: 0, y: 0, width: 0, height: 0 };
  constructor(readonly name: string) {}
  isDestroyed() { return this.destroyed; }
  isVisible() { return this.visible; }
  show() { this.visible = true; }
  hide() { this.visible = false; }
  focus() { this.focused = true; }
  destroy() { this.destroyed = true; }
  setBounds(b: { x: number; y: number; width: number; height: number }) { this.bounds = b; }
}

function openPair(reg: ClassicWindows<FakeWin>, owner: FakeWin, docId: string) {
  const panel = new FakeWin('panel');
  const diagram = new FakeWin('diagram');
  expect(reg.register(classicFrameName(docId, 'panel'), panel, owner)).toBe(true);
  expect(reg.register(classicFrameName(docId, 'diagram'), diagram, owner)).toBe(true);
  return { panel, diagram };
}

describe('ClassicWindows', () => {
  it('Classic opens two linked windows: the renderer opens them, main links them', () => {
    const reg = new ClassicWindows<FakeWin>();
    const owner = new FakeWin('main');
    // The renderer calls window.open; main's did-create-window registers each window under its frame name.
    const { panel, diagram } = openProgramWindows('d9', (name, surface) => {
      const w = new FakeWin(surface);
      reg.register(name, w, owner);
      return w;
    });
    expect(panel && diagram).toBeTruthy();
    expect(reg.partnerOf(panel!)).toBe(diagram);
    expect(reg.toggle(diagram!)).toEqual({ ok: true });
    expect(panel!.focused).toBe(true);
  });

  it('links the panel and diagram windows of one program', () => {
    const reg = new ClassicWindows<FakeWin>();
    const owner = new FakeWin('main');
    const { panel, diagram } = openPair(reg, owner, 'd1');
    const other = openPair(reg, owner, 'd2');
    expect(reg.partnerOf(panel)).toBe(diagram);
    expect(reg.partnerOf(diagram)).toBe(panel);
    expect(reg.partnerOf(other.panel)).toBe(other.diagram);
    expect(reg.infoOf(diagram)).toEqual({ docId: 'd1', surface: 'diagram' });
    expect(reg.docIds()).toEqual(['d1', 'd2']);
  });

  it('sends menu commands from a Classic window to the window that opened it', () => {
    const reg = new ClassicWindows<FakeWin>();
    const owner = new FakeWin('main');
    const { panel } = openPair(reg, owner, 'd1');
    expect(reg.ownerOf(panel)).toBe(owner);
    expect(reg.ownerOf(owner)).toBe(owner);
  });

  it('refuses frame names that are not Classic windows', () => {
    const reg = new ClassicWindows<FakeWin>();
    expect(reg.register('popup', new FakeWin('x'), new FakeWin('main'))).toBe(false);
    expect(reg.docIds()).toEqual([]);
  });

  it('toggle shows and focuses the partner, and reports a missing one', () => {
    const reg = new ClassicWindows<FakeWin>();
    const owner = new FakeWin('main');
    const { panel, diagram } = openPair(reg, owner, 'd1');
    diagram.hide();
    expect(reg.toggle(panel)).toEqual({ ok: true });
    expect(diagram.visible && diagram.focused).toBe(true);
    reg.unregister(diagram);
    expect(reg.toggle(panel)).toEqual({ ok: false, open: { docId: 'd1', surface: 'diagram' } });
    expect(reg.toggle(owner)).toBeNull();
  });

  it('closing a diagram hides it; closing a panel closes the program; a closing program lets both go', () => {
    const reg = new ClassicWindows<FakeWin>();
    const owner = new FakeWin('main');
    const { panel, diagram } = openPair(reg, owner, 'd1');
    expect(reg.closeAction(diagram)).toBe('hide');
    expect(reg.closeAction(panel)).toBe('close-program');
    expect(reg.closeAction(owner)).toBe('allow');
    reg.closeProgram('d1');
    expect(panel.destroyed && diagram.destroyed).toBe(true);
    expect(reg.docIds()).toEqual([]);
  });

  it('closeAll destroys every Classic window of an owner', () => {
    const reg = new ClassicWindows<FakeWin>();
    const owner = new FakeWin('main');
    const a = openPair(reg, owner, 'd1');
    const b = openPair(reg, owner, 'd2');
    reg.closeAll(owner);
    expect([a.panel, a.diagram, b.panel, b.diagram].every((w) => w.destroyed)).toBe(true);
    expect(reg.docIds()).toEqual([]);
  });

  it('tiles a program left (panel) and right (diagram) on the work area', () => {
    const reg = new ClassicWindows<FakeWin>();
    const owner = new FakeWin('main');
    const { panel, diagram } = openPair(reg, owner, 'd1');
    diagram.hide();
    const area = { x: 0, y: 25, width: 1440, height: 875 };
    expect(reg.tile('d1', area)).toBe(true);
    expect(panel.bounds).toEqual({ x: 0, y: 25, width: 720, height: 875 });
    expect(diagram.bounds).toEqual({ x: 720, y: 25, width: 720, height: 875 });
    expect(diagram.visible).toBe(true);
    expect(reg.tile('nope', area)).toBe(false);
  });
});

describe('bounds', () => {
  it('splits an odd width without a gap', () => {
    expect(tileBounds({ x: 10, y: 0, width: 1001, height: 600 })).toEqual({
      left: { x: 10, y: 0, width: 500, height: 600 }, right: { x: 510, y: 0, width: 501, height: 600 } });
  });
  it('opens new windows tiled', () => {
    const area = { x: 0, y: 0, width: 1200, height: 800 };
    expect(initialBounds('panel', area)).toEqual(tileBounds(area).left);
    expect(initialBounds('diagram', area)).toEqual(tileBounds(area).right);
  });
});
