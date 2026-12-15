// Main's book of Classic windows. Each program has a panel window and a diagram window, both opened by
// the renderer (window.open, so they share its stores) and registered here by frame name. Pure logic over a small
// window interface, so it is tested without Electron.
import { parseClassicFrame, type Surface } from '../../shared/classic';

export interface Rect { x: number; y: number; width: number; height: number }

export interface ClassicWin {
  isDestroyed(): boolean;
  isVisible(): boolean;
  show(): void;
  hide(): void;
  focus(): void;
  destroy(): void;
  setBounds(b: Rect): void;
}

interface Entry<W> { win: W; owner: W; docId: string; surface: Surface }

/** Left half and right half of a work area, with no gap. */
export function tileBounds(area: Rect): { left: Rect; right: Rect } {
  const half = Math.floor(area.width / 2);
  return {
    left: { x: area.x, y: area.y, width: half, height: area.height },
    right: { x: area.x + half, y: area.y, width: area.width - half, height: area.height },
  };
}

/** New Classic windows open tiled: the panel on the left, the diagram on the right. */
export function initialBounds(surface: Surface, area: Rect): Rect {
  const t = tileBounds(area);
  return surface === 'panel' ? t.left : t.right;
}

export type CloseAction = 'allow' | 'hide' | 'close-program';
export type ToggleResult = { ok: true } | { ok: false; open: { docId: string; surface: Surface } };

export class ClassicWindows<W extends ClassicWin> {
  private entries: Entry<W>[] = [];
  /** Programs being closed: their windows may close for real. */
  private closing = new Set<string>();

  /** Registers a window main created for `frameName`. False when the name is not a Classic window. */
  register(frameName: string, win: W, owner: W): boolean {
    const f = parseClassicFrame(frameName);
    if (!f) return false;
    this.entries = this.entries.filter((e) => !(e.docId === f.docId && e.surface === f.surface));
    this.entries.push({ win, owner, ...f });
    return true;
  }

  unregister(win: W): void {
    this.entries = this.entries.filter((e) => e.win !== win);
    for (const id of [...this.closing]) if (!this.entries.some((e) => e.docId === id)) this.closing.delete(id);
  }

  private entryOf(win: W): Entry<W> | undefined {
    return this.entries.find((e) => e.win === win && !e.win.isDestroyed());
  }

  find(docId: string, surface: Surface): W | undefined {
    return this.entries.find((e) => e.docId === docId && e.surface === surface && !e.win.isDestroyed())?.win;
  }

  infoOf(win: W): { docId: string; surface: Surface } | null {
    const e = this.entryOf(win);
    return e ? { docId: e.docId, surface: e.surface } : null;
  }

  /** The window menu commands go to: a Classic window's opener, any other window itself. */
  ownerOf(win: W): W {
    return this.entryOf(win)?.owner ?? win;
  }

  partnerOf(win: W): W | null {
    const e = this.entryOf(win);
    return e ? this.find(e.docId, e.surface === 'panel' ? 'diagram' : 'panel') ?? null : null;
  }

  docIds(): string[] {
    return [...new Set(this.entries.filter((e) => !e.win.isDestroyed()).map((e) => e.docId))];
  }

  /** Cmd+E in a Classic window: show and focus the other window of the program. Null when `win` is not Classic. */
  toggle(win: W): ToggleResult | null {
    const e = this.entryOf(win);
    if (!e) return null;
    const surface: Surface = e.surface === 'panel' ? 'diagram' : 'panel';
    return this.show(e.docId, surface) ? { ok: true } : { ok: false, open: { docId: e.docId, surface } };
  }

  /** Shows and focuses one window. False when it is not open. */
  show(docId: string, surface: Surface): boolean {
    const w = this.find(docId, surface);
    if (!w) return false;
    w.show();
    w.focus();
    return true;
  }

  /**
   * What the user's close does: a diagram window hides (the program stays open), a panel window closes the
   * program (which asks to save), and windows of a program already closing go.
   */
  closeAction(win: W): CloseAction {
    const e = this.entryOf(win);
    if (!e || this.closing.has(e.docId)) return 'allow';
    return e.surface === 'diagram' ? 'hide' : 'close-program';
  }

  /** The program closed: destroy both its windows. */
  closeProgram(docId: string): void {
    this.closing.add(docId);
    for (const e of this.entries.filter((x) => x.docId === docId)) if (!e.win.isDestroyed()) e.win.destroy();
    this.entries = this.entries.filter((x) => x.docId !== docId);
    this.closing.delete(docId);
  }

  /** The layout went back to LabFlow, or the owner window closed: destroy every Classic window it opened. */
  closeAll(owner?: W): void {
    for (const id of new Set(this.entries.filter((e) => !owner || e.owner === owner).map((e) => e.docId))) this.closeProgram(id);
  }

  /** Window > Tile Left and Right: the panel takes the left half, the diagram the right. */
  tile(docId: string, area: Rect): boolean {
    const panel = this.find(docId, 'panel');
    const diagram = this.find(docId, 'diagram');
    if (!panel && !diagram) return false;
    const t = tileBounds(area);
    for (const [w, b] of [[panel, t.left], [diagram, t.right]] as const) {
      if (!w) continue;
      w.setBounds(b);
      w.show();
    }
    return true;
  }
}
