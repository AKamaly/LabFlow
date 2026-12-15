import { describe, expect, it } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { buildMenuTemplate, formatAccelerator, shortcutRows } from './menu';

type Row = [string | undefined, string | undefined];

function rows(template: MenuItemConstructorOptions[]): [string | undefined, Row[]][] {
  return template.map((top) => [
    top.label,
    (Array.isArray(top.submenu) ? top.submenu : [])
      .filter((i) => i.type !== 'separator')
      .map((i): Row => [i.label, typeof i.accelerator === 'string' ? i.accelerator : undefined]),
  ]);
}

describe('buildMenuTemplate', () => {
  it('has the exact labels and accelerators', () => {
    expect(rows(buildMenuTemplate())).toEqual([
      ['LabFlow', [['About LabFlow', undefined], ['Settings…', 'CmdOrCtrl+,'], ['Hide', undefined], ['Quit', 'CmdOrCtrl+Q']]],
      ['File', [
        ['New Program', 'CmdOrCtrl+N'], ['New Project', 'CmdOrCtrl+Shift+N'], ['New Type…', undefined], ['New Control…', undefined],
        ['New Class…', undefined], ['New from Template…', undefined], ['Open…', 'CmdOrCtrl+O'], ['Open Project…', 'CmdOrCtrl+Shift+O'], ['Open Recent', undefined],
        ['Close', 'CmdOrCtrl+W'], ['Close Project', undefined], ['Save', 'CmdOrCtrl+S'], ['Save As…', 'CmdOrCtrl+Shift+S'], ['Save All', 'CmdOrCtrl+Alt+S'],
        ['Revert to Saved', undefined], ['Open Data Log…', undefined], ['Import from LabVIEW…', undefined],
        ['Print to PDF…', 'CmdOrCtrl+P'],
      ]],
      ['Edit', [
        ['Undo', 'CmdOrCtrl+Z'], ['Redo', 'CmdOrCtrl+Shift+Z'], ['Cut', undefined], ['Copy', undefined], ['Paste', undefined],
        ['Delete', undefined], ['Select All', undefined], ['Duplicate', 'CmdOrCtrl+D'], ['Quick Add…', 'CmdOrCtrl+K'], ['Find…', 'CmdOrCtrl+F'],
        ['Clean Up Diagram', 'CmdOrCtrl+Shift+U'], ['Remove Broken Wires', 'CmdOrCtrl+B'],
        ['Create Subprogram from Selection', 'CmdOrCtrl+Shift+M'], ['Make Current Values Default', 'CmdOrCtrl+Shift+D'],
      ]],
      ['View', [
        ['Panel / Diagram', 'CmdOrCtrl+E'], ['Split View', 'CmdOrCtrl+Shift+E'], ['Node Palette', 'CmdOrCtrl+1'], ['Control Palette', 'CmdOrCtrl+2'],
        ['Project', 'CmdOrCtrl+0'], ['Inspector', 'CmdOrCtrl+I'], ['Errors', 'CmdOrCtrl+L'], ['Probes', undefined], ['TestFlow Agent', 'CmdOrCtrl+J'],
        ['Zoom In', 'CmdOrCtrl+='], ['Zoom Out', 'CmdOrCtrl+-'], ['Zoom to Fit', 'CmdOrCtrl+9'], ['Theme', undefined],
      ]],
      ['Run', [
        ['Run', 'CmdOrCtrl+R'], ['Run Continuously', 'CmdOrCtrl+Shift+R'], ['Pause', 'CmdOrCtrl+Alt+P'], ['Abort', 'CmdOrCtrl+.'],
        ['Step Over', 'F6'], ['Step Into', 'F7'], ['Step Out', 'F8'], ['Highlight Flow', 'CmdOrCtrl+Shift+H'],
        ['Toggle Breakpoint', 'CmdOrCtrl+\\'],
      ]],
      ['Project', [['Source Control', undefined], ['Set Up Git Merge', undefined], ['Add Packed Library…', undefined]]],
      ['Tools', [['Instruments…', undefined], ['Compare Programs…', undefined], ['Analyze Project', undefined], ['Run Tests', 'CmdOrCtrl+Shift+T'], ['Build Packed Library…', undefined], ['Build Application…', undefined], ['Packs…', undefined], ['Node Reference', undefined], ['Examples…', undefined], ['Open Examples Folder', undefined]]],
      ['Window', []],
      ['Help', [['LabFlow Help', undefined], ['Context Help', 'CmdOrCtrl+Shift+/'], ['Keyboard Shortcuts', undefined], ['Show Log Folder', undefined], ['Copy Diagnostics', undefined], ['Report a Bug…', undefined]]],
    ]);
  });

  it('Windows and Linux have no app menu: Settings and Exit end File, About ends Help, no Hide', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const t = buildMenuTemplate({ platform });
      const r = rows(t);
      expect(r.map(([label]) => label)).toEqual(['File', 'Edit', 'View', 'Run', 'Project', 'Tools', 'Window', 'Help']);
      const file = r[0][1];
      expect(file.slice(-2)).toEqual([['Settings…', 'CmdOrCtrl+,'], ['Exit', 'Ctrl+Q']]);
      expect(r.find(([l]) => l === 'Help')![1].at(-1)).toEqual(['About LabFlow', undefined]);
      const all = JSON.stringify(t);
      expect(all).not.toContain('"hide"');
      expect(t.find((m) => m.label === 'File')!.submenu).toContainEqual(expect.objectContaining({ role: 'quit' }));
      // Every other item is the same as on the Mac.
      expect(r.slice(1, -1)).toEqual(rows(buildMenuTemplate()).slice(2, -1));
    }
  });

  it('uses the standard macOS window menu role', () => {
    const win = buildMenuTemplate().find((m) => m.label === 'Window');
    expect(win?.role).toBe('windowMenu');
  });

  it('sends the command id on click and lists recent files', () => {
    const sent: string[] = [];
    const opened: string[] = [];
    const t = buildMenuTemplate({ onCommand: (c) => sent.push(c), recent: ['/a/x.lfp'], onOpenRecent: (p) => opened.push(p) });
    const file = t.find((m) => m.label === 'File')!.submenu as MenuItemConstructorOptions[];
    (file.find((i) => i.label === 'New Program')!.click as () => void)();
    const recent = file.find((i) => i.label === 'Open Recent')!.submenu as MenuItemConstructorOptions[];
    (recent[0].click as () => void)();
    expect(sent).toEqual(['file.newProgram']);
    expect(opened).toEqual(['/a/x.lfp']);
    expect(recent[0].label).toBe('x.lfp');
  });

  it('View > Theme checks the current choice and reports a pick', () => {
    const picked: string[] = [];
    const t = buildMenuTemplate({ theme: 'dark', onTheme: (c) => picked.push(c) });
    const view = t.find((m) => m.label === 'View')!.submenu as MenuItemConstructorOptions[];
    const theme = view.find((i) => i.label === 'Theme')!.submenu as MenuItemConstructorOptions[];
    expect(theme.map((i) => [i.label, i.type, i.checked])).toEqual([['Match System', 'radio', false], ['Light', 'radio', false], ['Dark', 'radio', true]]);
    (theme[1].click as () => void)();
    expect(picked).toEqual(['light']);
  });
});

describe('Help > Keyboard Shortcuts', () => {
  it('formats accelerators the way each platform writes them', () => {
    expect(formatAccelerator('CmdOrCtrl+Shift+S', 'darwin')).toBe('⇧⌘S');
    expect(formatAccelerator('CmdOrCtrl+Alt+P', 'darwin')).toBe('⌥⌘P');
    expect(formatAccelerator('F6', 'darwin')).toBe('F6');
    expect(formatAccelerator('CmdOrCtrl+Shift+S', 'win32')).toBe('Ctrl+Shift+S');
    expect(formatAccelerator('CmdOrCtrl+\\', 'linux')).toBe('Ctrl+\\');
  });

  it('lists every accelerator the template binds, with its menu, and the clipboard roles', () => {
    const t = buildMenuTemplate();
    const rows = shortcutRows(t, 'darwin');
    const accels = (items: MenuItemConstructorOptions[]): number =>
      items.reduce((n, i) => n + (typeof i.accelerator === 'string' ? 1 : 0) + (Array.isArray(i.submenu) ? accels(i.submenu) : 0), 0);
    expect(rows.length).toBe(accels(t) + 5);   // the roles Cut, Copy, Paste, Select All and Hide
    expect(rows).toContainEqual({ menu: 'File', label: 'Save As…', accelerator: '⇧⌘S' });
    expect(rows).toContainEqual({ menu: 'Edit', label: 'Copy', accelerator: '⌘C' });
    expect(rows).toContainEqual({ menu: 'Run', label: 'Step Over', accelerator: 'F6' });
    expect(shortcutRows(t, 'win32').find((r) => r.label === 'Hide')).toBeUndefined();
  });
});
