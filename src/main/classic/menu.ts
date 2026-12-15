// The Classic parts of the application menu. Accelerators are written CmdOrCtrl+ in menu.ts; on
// Windows and Linux they are spelled Ctrl+ here (the same letters), and any plain Cmd+ becomes Ctrl+ too. Window gains Tile Left and Right, and
// View > Panel / Diagram goes to main first, which switches between a program's two Classic windows.
import type { MenuItemConstructorOptions } from 'electron';
import { t } from '../../shared/i18n';

export interface ClassicMenuDeps {
  platform: NodeJS.Platform;
  /**
   * Cmd+E. `win` is the window Electron says the click came from (the focused one). True when main handled it
   * (a Classic window); false sends it on to the renderer as before.
   */
  toggle(win: unknown): boolean;
  /** Window > Tile Left and Right, for the program of `win` (or the last Classic window used). */
  tile(win: unknown): void;
  /**
   * True while the Classic layout is on. The LabFlow layout has one window per app, so Tile Left and
   * Right had nothing to tile there; it shows only in Classic. Absent: always shown.
   */
  classicOn?(): boolean;
}

function mapAccelerator(a: MenuItemConstructorOptions['accelerator'], platform: NodeJS.Platform) {
  if (typeof a !== 'string' || platform === 'darwin') return a;
  return a.replace(/\bCmd(OrCtrl)?\+/g, 'Ctrl+');
}

function mapItems(items: MenuItemConstructorOptions[], deps: ClassicMenuDeps): MenuItemConstructorOptions[] {
  return items.map((item) => {
    const out: MenuItemConstructorOptions = { ...item };
    if (item.accelerator !== undefined) out.accelerator = mapAccelerator(item.accelerator, deps.platform);
    if (Array.isArray(item.submenu)) out.submenu = mapItems(item.submenu, deps);
    if ((item.id === 'view.toggleSurface' || item.label === 'Panel / Diagram') && item.click) {   // id: labels are translated
      const click = item.click;
      out.click = (menuItem, win, event) => {
        if (!deps.toggle(win)) click(menuItem, win, event);
      };
    }
    return out;
  });
}

function windowMenu(deps: ClassicMenuDeps): MenuItemConstructorOptions {
  const mac = deps.platform === 'darwin';
  const tiles = deps.classicOn ? deps.classicOn() : true;
  return {
    id: 'window',
    label: t('menu.window'),
    role: 'windowMenu',
    submenu: [
      { label: t('menu.tileLeftAndRight'), accelerator: mac ? 'CmdOrCtrl+T' : 'Ctrl+T', click: (_item, win) => deps.tile(win), visible: tiles },
      { type: 'separator', visible: tiles },
      { label: t('menu.minimize'), role: 'minimize' },
      { label: t('menu.zoom'), role: 'zoom' },
      ...(mac ? [{ type: 'separator' as const }, { label: t('menu.bringAllToFront'), role: 'front' as const }] : []),
    ],
  };
}

export function classicMenu(template: MenuItemConstructorOptions[], deps: ClassicMenuDeps): MenuItemConstructorOptions[] {
  return mapItems(template, deps).map((top) => (top.id === 'window' || top.label === 'Window' ? windowMenu(deps) : top));
}
