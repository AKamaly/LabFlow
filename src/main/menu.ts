// The application menu. Labels and accelerators are fixed by the plan; labels are translated.
// Clicks call onCommand with a MenuCommand id; main forwards most of them to the renderer.
import type { MenuItemConstructorOptions } from 'electron';
import { basename } from 'node:path';
import type { MenuCommand, ShortcutRow } from '../shared/ipc';
import { t } from '../shared/i18n';   // Labels come from the catalog

export interface MenuOptions {
  onCommand?: (cmd: MenuCommand) => void;
  onOpenRecent?: (path: string) => void;
  onClearRecent?: () => void;
  recent?: string[];
  /**
   * The menu's platform. Windows and Linux have no app menu: Settings and Exit go to the end of File,
   * About to the end of Help. Defaults to 'darwin', the layout the plan fixed; main passes process.platform.
   */
  platform?: NodeJS.Platform;
  /** View > Theme. The checked item, and what a click picks. */
  theme?: ThemeChoice;
  onTheme?: (theme: ThemeChoice) => void;
}

/** View > Theme. 'system' follows the OS. */
export type ThemeChoice = 'system' | 'light' | 'dark';
export const THEME_CHOICES: readonly ThemeChoice[] = ['system', 'light', 'dark'];
export function isThemeChoice(v: unknown): v is ThemeChoice {
  return typeof v === 'string' && (THEME_CHOICES as readonly string[]).includes(v);
}

export function buildMenuTemplate(opts: MenuOptions = {}): MenuItemConstructorOptions[] {
  const send = (cmd: MenuCommand) => () => opts.onCommand?.(cmd);
  const item = (label: string, cmd: MenuCommand, accelerator?: string): MenuItemConstructorOptions =>
    accelerator ? { id: cmd, label, accelerator, click: send(cmd) } : { id: cmd, label, click: send(cmd) };
  const sep: MenuItemConstructorOptions = { type: 'separator' };
  const recent = opts.recent ?? [];

  const recentMenu: MenuItemConstructorOptions[] = [
    ...recent.map((p): MenuItemConstructorOptions => ({ label: basename(p), toolTip: p, click: () => opts.onOpenRecent?.(p) })),
    ...(recent.length ? [sep] : []),
    { label: t('menu.clearMenu'), enabled: recent.length > 0, click: () => opts.onClearRecent?.() },
  ];
  const themeLabels: Record<ThemeChoice, string> = { system: t('menu.view.themeSystem'), light: t('menu.view.themeLight'), dark: t('menu.view.themeDark') };
  const themeMenu: MenuItemConstructorOptions[] = THEME_CHOICES.map((c) => ({
    id: `theme.${c}`, label: themeLabels[c], type: 'radio', checked: (opts.theme ?? 'system') === c, click: () => opts.onTheme?.(c),
  }));

  return applyMenuHooks(forPlatform([
    {
      label: 'LabFlow',
      submenu: [
        { label: t('menu.about'), role: 'about' },
        sep,
        item(t('menu.app.settings'), 'app.settings', 'CmdOrCtrl+,'),
        sep,
        { label: t('menu.hide'), role: 'hide' },
        sep,
        { label: t('menu.quit'), role: 'quit', accelerator: 'CmdOrCtrl+Q' },
      ],
    },
    {
      label: t('menu.file'),
      submenu: [
        item(t('menu.file.newProgram'), 'file.newProgram', 'CmdOrCtrl+N'),
        item(t('menu.file.newProject'), 'file.newProject', 'CmdOrCtrl+Shift+N'),
        item(t('menu.file.newType'), 'file.newType'),
        item(t('menu.file.newControl'), 'file.newControl'),
        item(t('menu.file.newClass'), 'file.newClass'),
        item(t('menu.file.newFromTemplate'), 'file.newFromTemplate'),
        item(t('menu.file.open'), 'file.open', 'CmdOrCtrl+O'),
        item(t('menu.file.openProject'), 'file.openProject', 'CmdOrCtrl+Shift+O'),
        { label: t('menu.openRecent'), submenu: recentMenu },
        sep,
        item(t('menu.file.close'), 'file.close', 'CmdOrCtrl+W'),
        item(t('menu.file.closeProject'), 'file.closeProject'),
        item(t('menu.file.save'), 'file.save', 'CmdOrCtrl+S'),
        item(t('menu.file.saveAs'), 'file.saveAs', 'CmdOrCtrl+Shift+S'),
        item(t('menu.file.saveAll'), 'file.saveAll', 'CmdOrCtrl+Alt+S'),
        item(t('menu.file.revert'), 'file.revert'),
        sep,
        item(t('menu.file.openDataLog'), 'file.openDataLog'),
        item(t('menu.file.importLabview'), 'file.importLabview'),
        sep,
        item(t('menu.file.printPdf'), 'file.printPdf', 'CmdOrCtrl+P'),
      ],
    },
    {
      label: t('menu.edit'),
      submenu: [
        item(t('menu.edit.undo'), 'edit.undo', 'CmdOrCtrl+Z'),
        item(t('menu.edit.redo'), 'edit.redo', 'CmdOrCtrl+Shift+Z'),
        sep,
        // Roles keep native text editing working; the diagram listens for the DOM clipboard events.
        { label: t('menu.cut'), role: 'cut' },
        { label: t('menu.copy'), role: 'copy' },
        { label: t('menu.paste'), role: 'paste' },
        { label: t('menu.delete'), role: 'delete' },
        { label: t('menu.selectAll'), role: 'selectAll' },
        item(t('menu.edit.duplicate'), 'edit.duplicate', 'CmdOrCtrl+D'),
        sep,
        item(t('menu.edit.quickAdd'), 'edit.quickAdd', 'CmdOrCtrl+K'),
        item(t('menu.edit.find'), 'edit.find', 'CmdOrCtrl+F'),
        sep,
        item(t('menu.edit.cleanUp'), 'edit.cleanUp', 'CmdOrCtrl+Shift+U'),
        item(t('menu.edit.removeBrokenWires'), 'edit.removeBrokenWires', 'CmdOrCtrl+B'),
        item(t('menu.edit.createSubprogram'), 'edit.createSubprogram', 'CmdOrCtrl+Shift+M'),
        item(t('menu.edit.makeDefault'), 'edit.makeDefault', 'CmdOrCtrl+Shift+D'),
      ],
    },
    {
      label: t('menu.view'),
      submenu: [
        item(t('menu.view.toggleSurface'), 'view.toggleSurface', 'CmdOrCtrl+E'),
        item(t('menu.view.split'), 'view.split', 'CmdOrCtrl+Shift+E'),
        sep,
        item(t('menu.view.nodePalette'), 'view.nodePalette', 'CmdOrCtrl+1'),
        item(t('menu.view.controlPalette'), 'view.controlPalette', 'CmdOrCtrl+2'),
        item(t('menu.view.project'), 'view.project', 'CmdOrCtrl+0'),
        item(t('menu.view.inspector'), 'view.inspector', 'CmdOrCtrl+I'),
        item(t('menu.view.errors'), 'view.errors', 'CmdOrCtrl+L'),
        item(t('menu.view.probes'), 'view.probes'),
        item(t('menu.view.agent'), 'view.agent', 'CmdOrCtrl+J'),
        sep,
        item(t('menu.view.zoomIn'), 'view.zoomIn', 'CmdOrCtrl+='),
        item(t('menu.view.zoomOut'), 'view.zoomOut', 'CmdOrCtrl+-'),
        item(t('menu.view.zoomFit'), 'view.zoomFit', 'CmdOrCtrl+9'),
        sep,
        { label: t('menu.view.theme'), submenu: themeMenu },
      ],
    },
    {
      label: t('menu.run'),
      submenu: [
        item(t('menu.run.run'), 'run.run', 'CmdOrCtrl+R'),
        item(t('menu.run.continuous'), 'run.continuous', 'CmdOrCtrl+Shift+R'),
        item(t('menu.run.pause'), 'run.pause', 'CmdOrCtrl+Alt+P'),
        item(t('menu.run.abort'), 'run.abort', 'CmdOrCtrl+.'),
        sep,
        item(t('menu.run.stepOver'), 'run.stepOver', 'F6'),
        item(t('menu.run.stepInto'), 'run.stepInto', 'F7'),
        item(t('menu.run.stepOut'), 'run.stepOut', 'F8'),
        sep,
        item(t('menu.run.highlight'), 'run.highlight', 'CmdOrCtrl+Shift+H'),
        item(t('menu.run.breakpoint'), 'run.breakpoint', 'CmdOrCtrl+\\'),
      ],
    },
    {
      label: t('menu.project'),
      submenu: [
        item(t('menu.view.git'), 'view.git'),
        item(t('menu.project.gitMerge'), 'project.gitMerge'),
        sep,
        item(t('menu.project.addPackedLibrary'), 'project.addPackedLibrary'),
      ],
    },
    {
      label: t('menu.tools'),
      submenu: [
        item(t('menu.tools.instruments'), 'tools.instruments'),
        item(t('menu.tools.compare'), 'tools.compare'),
        sep,
        item(t('menu.tools.analyze'), 'tools.analyze'),
        item(t('menu.tools.runTests'), 'tools.runTests', 'CmdOrCtrl+Shift+T'),
        item(t('menu.tools.buildPackedLibrary'), 'tools.buildPackedLibrary'),
        item(t('menu.tools.buildApp'), 'tools.buildApp'),
        sep,
        item(t('menu.tools.packs'), 'tools.packs'),
        item(t('menu.tools.nodeReference'), 'tools.nodeReference'),
        item(t('menu.tools.examplesBrowser'), 'tools.examplesBrowser'),
        item(t('menu.tools.examples'), 'tools.examples'),
      ],
    },
    { id: 'window', label: t('menu.window'), role: 'windowMenu' },
    {
      label: t('menu.help'),
      role: 'help',
      submenu: [
        item(t('menu.help.help'), 'help.help'),
        item(t('menu.help.contextHelp'), 'help.contextHelp', 'CmdOrCtrl+Shift+/'),
        item(t('menu.help.shortcuts'), 'help.shortcuts'),
        item(t('menu.help.logFolder'), 'help.logFolder'),
        item(t('menu.help.copyDiagnostics'), 'help.copyDiagnostics'),
        item(t('menu.help.reportBug'), 'help.reportBug'),
      ],
    },
  ], opts.platform ?? 'darwin'));
}

/**
 * Windows and Linux: there is no application menu there, so a first "LabFlow" menu would hold Hide
 * (a macOS-only role) and Quit. Its items move: Settings and Exit to the end of File, About to the end of Help.
 */
function forPlatform(template: MenuItemConstructorOptions[], platform: NodeJS.Platform): MenuItemConstructorOptions[] {
  if (platform === 'darwin') return template;
  const [appMenu, ...rest] = template;
  const appItems = Array.isArray(appMenu?.submenu) ? appMenu.submenu : [];
  const settings = appItems.find((i) => i.id === 'app.settings');
  const about = appItems.find((i) => i.role === 'about');
  const sep: MenuItemConstructorOptions = { type: 'separator' };
  return rest.map((m, i) => {
    const sub = Array.isArray(m.submenu) ? m.submenu : null;
    if (i === 0 && sub) {   // File
      return { ...m, submenu: [...sub, sep, ...(settings ? [settings, sep] : []), { label: t('menu.exit'), role: 'quit' as const, accelerator: 'Ctrl+Q' }] };
    }
    if (m.role === 'help' && sub && about) return { ...m, submenu: [...sub, sep, about] };
    return m;
  });
}

// ---- The Classic layout adjusts the template (src/main/classic/menu.ts). Empty unless main adds one.
type MenuHook = (template: MenuItemConstructorOptions[]) => MenuItemConstructorOptions[];
const menuHooks: MenuHook[] = [];
export function addMenuHook(hook: MenuHook): void {
  menuHooks.push(hook);
}
function applyMenuHooks(template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return menuHooks.reduce((t, hook) => hook(t), template);
}

// ---- Help > Keyboard Shortcuts lists what the built menu really binds. ----

/** Accelerators Electron gives these roles when the template sets none. */
const ROLE_ACCELERATORS: Record<string, string> = {
  cut: 'CmdOrCtrl+X', copy: 'CmdOrCtrl+C', paste: 'CmdOrCtrl+V', selectAll: 'CmdOrCtrl+A', hide: 'Command+H', minimize: 'CmdOrCtrl+M',
};

/** `CmdOrCtrl+Shift+S` as the platform writes it: `⇧⌘S` on the Mac, `Ctrl+Shift+S` elsewhere. */
export function formatAccelerator(acc: string, platform: NodeJS.Platform): string {
  const parts = acc.split('+').filter(Boolean);
  const key = parts.pop() ?? '';
  const mods = parts.map((m) => m.toLowerCase());
  if (platform === 'darwin') {
    const order: [string[], string][] = [[['ctrl', 'control'], '⌃'], [['alt', 'option'], '⌥'], [['shift'], '⇧'], [['cmdorctrl', 'commandorcontrol', 'cmd', 'command', 'super', 'meta'], '⌘']];
    return order.filter(([names]) => mods.some((m) => names.includes(m))).map(([, sym]) => sym).join('') + key;
  }
  const name = (m: string) => (['cmdorctrl', 'commandorcontrol', 'ctrl', 'control', 'cmd', 'command'].includes(m) ? 'Ctrl'
    : m === 'alt' || m === 'option' ? 'Alt' : m === 'shift' ? 'Shift' : m === 'super' || m === 'meta' ? 'Super' : m);
  return [...new Set(mods.map(name))].concat(key).join('+');
}

/** Every menu item with a shortcut, in menu order, with its top-level menu's label. */
export function shortcutRows(template: MenuItemConstructorOptions[], platform: NodeJS.Platform = process.platform): ShortcutRow[] {
  const rows: ShortcutRow[] = [];
  const walk = (menu: string, items: MenuItemConstructorOptions[]) => {
    for (const i of items) {
      if (i.visible === false || i.type === 'separator') continue;
      if (Array.isArray(i.submenu)) walk(menu, i.submenu);
      const acc = typeof i.accelerator === 'string' ? i.accelerator : i.role ? ROLE_ACCELERATORS[i.role] : undefined;
      if (acc && i.label && !(platform !== 'darwin' && i.role === 'hide')) rows.push({ menu, label: i.label, accelerator: formatAccelerator(acc, platform) });
    }
  };
  for (const top of template) if (Array.isArray(top.submenu)) walk(top.label ?? '', top.submenu);
  return rows;
}
