import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectRuntime, editorAllowed, EDITOR_REFUSED, installRuntime, lockMenu, isRuntimeHash, readManifest, runtimeDirFromArgv, runtimeMenuTemplate } from './runtime-mode';

const manifest = JSON.stringify({ format: 'labflow.app', version: 1, name: 'Logger', title: 'Bench Logger', appVersion: '1.0.0',
  bundleId: 'com.testflowinc.labflow.app.logger', main: 'main.lfp', packs: [], files: ['main.lfp'] });
// Keys are '/' paths; the code joins with node:path, which gives '\\' on Windows, so lookups compare by '/'.
const slash = (p: string) => p.split('\\').join('/');
const files = (map: Record<string, string>) => ({ exists: (p: string) => slash(p) in map, read: (p: string) => {
  if (!(slash(p) in map)) throw new Error('ENOENT');
  return map[slash(p)];
} });

describe('runtime mode', () => {
  it('reads --lf-runtime <dir> and --lf-runtime=<dir>', () => {
    expect(runtimeDirFromArgv(['LabFlow', '--lf-runtime', '/apps/x'])).toBe('/apps/x');
    expect(runtimeDirFromArgv(['LabFlow', '--lf-runtime=/apps/y'])).toBe('/apps/y');
    expect(runtimeDirFromArgv(['LabFlow', '--lf-runtime'])).toBeNull();
    expect(runtimeDirFromArgv(['LabFlow', 'file.lfp'])).toBeNull();
  });

  it('a built app finds lf-app beside itself; the plain editor does not', () => {
    const fs = files({ '/A.app/Contents/Resources/lf-app/app.json': manifest });
    expect(detectRuntime({ argv: ['A'], resourcesPath: '/A.app/Contents/Resources', packaged: true, ...fs }))
      .toMatchObject({ dir: join('/A.app/Contents/Resources/lf-app'), main: join('/A.app/Contents/Resources/lf-app/main.lfp'), manifest: { title: 'Bench Logger' } });
    expect(detectRuntime({ argv: ['A'], resourcesPath: '/L.app/Contents/Resources', packaged: true, ...fs })).toBeNull();
    // From source the flag is the only way in.
    expect(detectRuntime({ argv: ['e', '.'], resourcesPath: '/A.app/Contents/Resources', packaged: false, ...fs })).toBeNull();
    expect(detectRuntime({ argv: ['e', '.', '--lf-runtime', '/d'], resourcesPath: '/r', packaged: false, ...files({ '/d/app.json': manifest }) }))
      .toMatchObject({ main: join('/d/main.lfp') });
  });

  it('refuses a bad or escaping manifest', () => {
    expect(() => readManifest('/d', files({}).read)).toThrow('missing or is not valid JSON');
    expect(() => readManifest('/d', files({ '/d/app.json': '{"format":"x"}' }).read)).toThrow('not a LabFlow app manifest');
    expect(() => readManifest('/d', files({ '/d/app.json': manifest.replace('"main.lfp"', '"../x.lfp"') }).read)).toThrow('must be inside');
    // Windows forms of the same escape: a drive, a UNC root, '..' with a backslash.
    for (const main of ['C:\\x.lfp', 'C:x.lfp', '\\\\srv\\s\\x.lfp', '..\\x.lfp', 'sub\\..\\..\\x.lfp']) {
      expect(() => readManifest('/d', files({ '/d/app.json': manifest.replace('"main.lfp"', JSON.stringify(main)) }).read), main).toThrow('must be inside');
    }
  });

  it('runtime mode refuses to open the editor', () => {
    const mode = detectRuntime({ argv: ['x', '--lf-runtime', '/d'], resourcesPath: '/r', packaged: true, ...files({ '/d/app.json': manifest }) });
    expect(editorAllowed(mode)).toEqual({ ok: false, error: EDITOR_REFUSED });
    expect(editorAllowed(null)).toEqual({ ok: true });
    // The menu is Quit alone: no File, Edit, View, Run or Tools items to reach the editor with.
    let quit = 0;
    const menu = runtimeMenuTemplate('Bench Logger', () => quit++);
    expect(menu).toHaveLength(1);
    const items = menu[0].submenu as { label?: string; click?: () => void }[];
    expect(items.map((i) => i.label)).toEqual(['Quit Bench Logger']);
    items[0].click!();
    expect(quit).toBe(1);
    expect(isRuntimeHash('#runtime')).toBe(true);
    expect(isRuntimeHash('')).toBe(false);
  });
});

describe('installRuntime', () => {
  it('sets the Quit-only menu and title, opens the main program, and quits when the run stops (not on an error)', async () => {
    const mode = detectRuntime({ argv: ['x', '--lf-runtime', '/d'], resourcesPath: '/r', packaged: true, ...files({ '/d/app.json': manifest }) })!;
    const handlers: Record<string, (...a: unknown[]) => void> = {};
    let loaded: (() => void) | undefined;
    const win = {
      setTitle: (t: string) => (handlers.title = () => t),
      on: (ev: string, cb: (...a: unknown[]) => void) => (handlers[ev] = cb),
      webContents: { once: (_ev: string, cb: () => void) => (loaded = cb) },
    };
    const calls: string[] = [];
    let engine: ((e: { t: string; result?: { status: string } }) => void) | undefined;
    installRuntime({
      mode, win: win as never, setMenu: (t) => calls.push(`menu:${t[0].label}`), exit: (c) => calls.push(`exit:${c}`), showError: (m) => calls.push(`error:${m}`),
      openPath: async (p) => (calls.push(`open:${p}`), { ok: true }), onEngineEvent: (cb) => (engine = cb), lingerMs: 0,
    });
    expect(calls).toEqual(['menu:Bench Logger']);
    loaded!();
    await Promise.resolve();
    expect(calls).toContain(`open:${join('/d/main.lfp')}`);
    engine!({ t: 'finished', result: { status: 'error' } });
    await new Promise((r) => setTimeout(r, 5));
    expect(calls.filter((c) => c.startsWith('exit'))).toEqual([]);
    engine!({ t: 'finished', result: { status: 'ok' } });
    await new Promise((r) => setTimeout(r, 5));
    expect(calls).toContain('exit:0');
  });
});

describe('installRuntime, closing during a run', () => {
  it('closing the window asks first; Cancel keeps the app, yes exits through the graceful exit', async () => {
    const mode = detectRuntime({ argv: ['x', '--lf-runtime', '/d'], resourcesPath: '/r', packaged: true, ...files({ '/d/app.json': manifest }) })!;
    const handlers: Record<string, (...a: unknown[]) => void> = {};
    const win = { setTitle: () => {}, on: (ev: string, cb: (...a: unknown[]) => void) => (handlers[ev] = cb), webContents: { once: () => {} } };
    const calls: string[] = [];
    let answer = false;
    let menuQuit: (() => void) | undefined;
    installRuntime({
      mode, win: win as never, setMenu: (t) => { menuQuit = (t[0].submenu as { click: () => void }[])[0].click; }, exit: (c) => calls.push(`exit:${c}`),
      showError: () => {}, openPath: async () => ({ ok: true }), onEngineEvent: () => {}, lingerMs: 0,
      confirmExit: async () => (calls.push('ask'), answer),
    });
    let prevented = 0;
    handlers.close!({ preventDefault: () => { prevented++; } });
    await new Promise((r) => setTimeout(r, 0));
    expect(prevented).toBe(1);
    expect(calls).toEqual(['ask']);
    answer = true;
    menuQuit!();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual(['ask', 'ask', 'exit:0']);
  });
});

describe('lockMenu', () => {
  it('keeps the runtime menu when the shell later sets its own', () => {
    const set: unknown[] = [];
    const menu = { buildFromTemplate: (t: unknown[]) => ({ t }), setApplicationMenu: (m: unknown) => void set.push(m) };
    lockMenu(menu, runtimeMenuTemplate('App'));
    menu.setApplicationMenu({ editor: true });
    expect(set).toHaveLength(2);
    expect(set[1]).toBe(set[0]);
  });
});
