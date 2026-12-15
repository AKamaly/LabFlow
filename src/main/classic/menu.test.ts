import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { buildMenuTemplate } from '../menu';
import { classicMenu } from './menu';

const sub = (t: MenuItemConstructorOptions[], label: string) =>
  (t.find((m) => m.label === label)?.submenu ?? []) as MenuItemConstructorOptions[];
const accels = (t: MenuItemConstructorOptions[]): string[] =>
  t.flatMap((m) => [...(typeof m.accelerator === 'string' ? [m.accelerator] : []), ...(Array.isArray(m.submenu) ? accels(m.submenu) : [])]);

const deps = (over: Partial<Parameters<typeof classicMenu>[1]> = {}) =>
  ({ platform: 'darwin' as NodeJS.Platform, toggle: () => false, tile: () => undefined, ...over });

describe('classicMenu', () => {
  it('keeps Cmd accelerators on the Mac and uses Ctrl on Windows and Linux', () => {
    const mac = classicMenu(buildMenuTemplate(), deps());
    expect(accels(mac)).toContain('CmdOrCtrl+E');
    for (const platform of ['win32', 'linux'] as const) {
      const pc = accels(classicMenu(buildMenuTemplate(), deps({ platform })));
      expect(pc.filter((a) => a.includes('Cmd'))).toEqual([]);
      expect(pc).toEqual(expect.arrayContaining(['Ctrl+E', 'Ctrl+R', 'Ctrl+.', 'Ctrl+K', 'Ctrl+T', 'F6']));
    }
  });

  it('adds Window > Tile Left and Right (Cmd+T)', () => {
    const tile = vi.fn();
    const win = sub(classicMenu(buildMenuTemplate(), deps({ tile })), 'Window');
    const item = win.find((i) => i.label === 'Tile Left and Right');
    expect(item?.accelerator).toBe('CmdOrCtrl+T');
    (item?.click as (i: unknown, w: unknown) => void)(undefined, 'W');
    expect(tile).toHaveBeenCalledWith('W');
    expect(win.some((i) => i.role === 'minimize')).toBe(true);
  });

  it('lets a Classic window take Panel / Diagram before the renderer does', () => {
    const sent: string[] = [];
    let classic = true;
    const t = classicMenu(buildMenuTemplate({ onCommand: (c) => sent.push(c) }), deps({ toggle: () => classic }));
    const item = sub(t, 'View').find((i) => i.label === 'Panel / Diagram');
    (item?.click as () => void)();
    expect(sent).toEqual([]);
    classic = false;
    (item?.click as () => void)();
    expect(sent).toEqual(['view.toggleSurface']);
  });

  it('shows Tile Left and Right only while the Classic layout is on', () => {
    let on = false;
    const tile = () => sub(classicMenu(buildMenuTemplate(), deps({ classicOn: () => on })), 'Window').find((i) => i.label === 'Tile Left and Right');
    expect(tile()?.visible).toBe(false);
    on = true;
    expect(tile()?.visible).toBe(true);
  });
});
