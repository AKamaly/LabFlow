// Which Classic windows the renderer opens and closes. Pure, no DOM, so main's tests can use it too.
import { classicFrameName, type Surface } from '../../shared/classic';
import { t as tr } from '../../shared/i18n';

export const SURFACES: readonly Surface[] = ['panel', 'diagram'];

/** Opens a program's two windows, panel first. `open` is window.open in the app. */
export function openProgramWindows<W>(docId: string, open: (frameName: string, surface: Surface) => W | null): Record<Surface, W | null> {
  return { panel: open(classicFrameName(docId, 'panel'), 'panel'), diagram: open(classicFrameName(docId, 'diagram'), 'diagram') };
}

/** Programs that need windows opened (new tabs) and programs whose windows should go (closed or replaced tabs). */
export function windowsPlan(classic: boolean, tabs: string[], shown: string[]): { open: string[]; close: string[] } {
  if (!classic) return { open: [], close: shown };
  return { open: tabs.filter((t) => !shown.includes(t)), close: shown.filter((s) => !tabs.includes(s)) };
}

/** The window title: program name, surface, and a star when unsaved. */
export function windowTitle(name: string, surface: Surface, dirty: boolean): string {
  return `${name} ${surface === 'panel' ? tr('common.panel') : tr('common.diagram')}${dirty ? ' *' : ''}`;
}
