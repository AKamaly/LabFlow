// Fix wave (renderer): which window has focus. The Classic layout renders each program's panel and diagram into
// windows opened with window.open; they share this renderer, so `document` and `instanceof` checks see the main
// window only. Commands that act on "the focused field" (Undo, Redo, committing a typed value) look it up here.
import { classicFrameName, type Surface } from '../../shared/classic';
import { useClassic } from '../classic/store';

const windows = new Map<string, Window>();

/** ClassicHost registers each window it opens under its frame name, and drops it when it goes. */
export function registerRealm(name: string, win: Window): void {
  windows.set(name, win);
}
export function unregisterRealm(name: string): void {
  windows.delete(name);
}
/** True while a Classic window with that frame name is open. */
export function realmOpen(name: string): boolean {
  const w = windows.get(name);
  return !!w && !w.closed;
}

/** The frame name of the Classic window with focus, or null for the main window. */
export function focusedRealmName(): string | null {
  const c = useClassic.getState();
  if (c.layout !== 'classic' || !c.focused) return null;
  const name = classicFrameName(c.focused.docId, c.focused.surface);
  return realmOpen(name) ? name : null;
}

/** The document of the window with focus: a Classic window's own, or the main window's. */
export function focusedDocument(): Document | null {
  const name = focusedRealmName();
  if (name) return windows.get(name)!.document;
  return typeof document === 'undefined' ? null : document;
}

/** A text field, by tag name: elements of a Classic window belong to another realm, so `instanceof` fails there. */
export function isEditableElement(el: Element | null | undefined): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!(el as HTMLElement).isContentEditable;
}

/**
 * Commits a value still being typed (I12): fields commit on blur or Enter, and a menu accelerator (Cmd+R) does
 * neither. Blurs the focused text field of a panel control in the focused window, so its onBlur commit runs now.
 */
export function commitFocusedField(): void {
  const docs = new Set<Document>();
  const d = focusedDocument();
  if (d) docs.add(d);
  if (typeof document !== 'undefined') docs.add(document);
  for (const doc of docs) {
    const el = doc.activeElement as HTMLElement | null;
    if (el && isEditableElement(el) && el.closest?.('.lf-item') && typeof el.blur === 'function') el.blur();
  }
}

/**
 * I1, I2: Delete, Backspace, Cmd+A, copy, cut and paste act on the diagram only when focus is inside its canvas
 * (in its own window's document, so never across Classic windows), never in a text field, and never while the user
 * has text selected (copying from Help).
 */
export function diagramOwnsKeys(root: { contains(n: Node | null): boolean } | null, active: Element | null, textSelected: boolean): boolean {
  return !!root && !!active && root.contains(active) && !isEditableElement(active) && !textSelected;
}

/** I4: keys typed into a control's own field (or a label editor) belong to it, not to the panel's shortcuts. */
export function panelKeyBelongsToField(target: EventTarget | null): boolean {
  const el = target as (Element & { isContentEditable?: boolean }) | null;
  if (!el || typeof el.tagName !== 'string') return false;
  if (isEditableElement(el)) return true;
  return typeof el.closest === 'function' && !!el.closest('.lf-item-body');
}

/**
 * I15: which window shows a run's dialogs. In Classic, the program's window the user is in (else its panel window,
 * else its diagram window); null means the main window (not Classic, or the program has no Classic window open).
 */
export function dialogHost(docId: string | undefined, focused: { docId: string; surface: Surface } | null, open: (name: string) => boolean):
  { docId: string; surface: Surface } | null {
  if (!docId) return null;
  if (focused?.docId === docId && open(classicFrameName(docId, focused.surface))) return focused;
  for (const surface of ['panel', 'diagram'] as const) if (open(classicFrameName(docId, surface))) return { docId, surface };
  return null;
}

/** I14: a dialog portals into the body of the window its anchor is in (a Classic diagram window has its own). */
export function portalHost(anchor: { ownerDocument?: { body: HTMLElement | null } | null } | null): HTMLElement | null {
  return anchor?.ownerDocument?.body ?? null;
}
