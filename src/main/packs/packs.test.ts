import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PackHost } from '../../engine/packs';
import { INSTALL_WARNING } from '../../shared/packs';
import { SettingsStore } from '../settings';
import { packIpcHandlers, PACK_IPC } from './ipc';
import { PackService } from './manager';
import { makePackProtocolHandler, resolvePackAsset } from './protocol';

const ACME = resolve(dirname(fileURLToPath(import.meta.url)), '../../engine/packs/fixtures/acme');
const roots: string[] = [];
afterAll(() => { for (const d of roots) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'lf-mpacks-')); roots.push(d); return d; };

let base: string;
let userRoot: string;
let projectRoot: string;
let settings: SettingsStore;
let svc: PackService;

function copyAcme(to: string, patch: Record<string, unknown> = {}): string {
  cpSync(ACME, to, { recursive: true });
  const m = JSON.parse(readFileSync(join(to, 'lfpack.json'), 'utf8'));
  writeFileSync(join(to, 'lfpack.json'), JSON.stringify({ ...m, ...patch }));
  return to;
}

beforeEach(() => {
  base = tmp();
  userRoot = join(base, 'user-packs');
  projectRoot = join(base, 'project/packs');
  settings = new SettingsStore(join(base, 'settings.json'));
  svc = new PackService({ userRoot, projectRoot: () => projectRoot, settings });
});

describe('PackService', () => {
  it('lists core when nothing is installed', async () => {
    const list = await svc.list();
    expect(list.map((p) => [p.id, p.scope, p.enabled])).toEqual([['core', 'core', true]]);
  });

  it('inspects a folder without running its code and shows its permissions', async () => {
    const src = copyAcme(join(base, 'download/acme'), { permissions: ['files', 'instruments'] });
    writeFileSync(join(src, 'entry.mjs'), 'throw new Error("must not run");');
    const r = await svc.inspect(src);
    expect(r).toMatchObject({ ok: true, folder: src, manifest: { id: 'acme' }, replaces: null,
      permissions: [{ id: 'files', text: 'Read and write files on this Mac' }, { id: 'instruments', text: 'Open and talk to instruments' }] });
    expect(r.ok && r.files).toBe(3);
  });

  it('installs into the user packs folder, enabled', async () => {
    const src = copyAcme(join(base, 'download/acme-1.0'));
    const list = await svc.install(src, 'user');
    expect(existsSync(join(userRoot, 'acme/lfpack.json'))).toBe(true);
    expect(existsSync(join(userRoot, 'acme/ui/Dial.js'))).toBe(true);
    expect(list.find((p) => p.id === 'acme')).toMatchObject({ scope: 'user', enabled: true, trusted: true, dir: join(userRoot, 'acme') });
    expect(await svc.engineRequest()).toEqual({ dirs: [join(userRoot, 'acme')], disabled: [] });
  });

  it('refuses an invalid pack, a pack with symlinks, and a second install of the same id', async () => {
    const bad = copyAcme(join(base, 'download/bad'), { engineApi: 2 });
    await expect(svc.install(bad, 'user')).rejects.toThrow('needs LabFlow engine API 2');
    const linked = copyAcme(join(base, 'download/linked'));
    symlinkSync('/etc/hosts', join(linked, 'hosts'));
    await expect(svc.install(linked, 'user')).rejects.toThrow('This pack contains a link (hosts). Packs must be plain files and folders.');
    await svc.install(copyAcme(join(base, 'download/a1')), 'user');
    await expect(svc.install(copyAcme(join(base, 'download/a2')), 'user')).rejects.toThrow('Pack acme is already installed. Uninstall it first, or choose Replace.');
    const replaced = copyAcme(join(base, 'download/a3'), { version: '2.0.0' });
    await svc.install(replaced, 'user', { replace: true });
    expect((await svc.list()).find((p) => p.id === 'acme')?.manifest?.version).toBe('2.0.0');
    expect(existsSync(join(userRoot, '.staging'))).toBe(false);
  });

  it('uninstall removes the folder', async () => {
    await svc.install(copyAcme(join(base, 'download/acme')), 'user');
    await svc.uninstall('acme', 'user');
    expect(existsSync(join(userRoot, 'acme'))).toBe(false);
    await expect(svc.uninstall('acme', 'user')).rejects.toThrow('No user pack acme is installed.');
    await expect(svc.uninstall('../etc', 'user')).rejects.toThrow('No user pack ../etc is installed.');
  });

  it('enable and disable persist in settings', async () => {
    await svc.install(copyAcme(join(base, 'download/acme')), 'user');
    await svc.setEnabled('acme', 'user', false);
    expect((await svc.list()).find((p) => p.id === 'acme')?.enabled).toBe(false);
    expect(await svc.engineRequest()).toEqual({ dirs: [join(userRoot, 'acme')], disabled: ['acme'] });
    const again = new PackService({ userRoot, projectRoot: () => projectRoot, settings });
    expect((await again.list()).find((p) => p.id === 'acme')?.enabled).toBe(false);
    await again.setEnabled('acme', 'user', true);
    expect(await svc.engineRequest()).toEqual({ dirs: [join(userRoot, 'acme')], disabled: [] });
    await expect(svc.setEnabled('core', 'user', false)).rejects.toThrow('No user pack core is installed.');
  });

  it('a project pack runs only after the user enables it, then wins over the user copy', async () => {
    await svc.install(copyAcme(join(base, 'download/acme')), 'user');
    copyAcme(join(projectRoot, 'acme'));
    let list = await svc.list();
    expect(list.find((p) => p.scope === 'project')).toMatchObject({ id: 'acme', enabled: false, trusted: false });
    expect(list.find((p) => p.scope === 'user')).toMatchObject({ enabled: true });
    expect(list.find((p) => p.scope === 'user')?.shadowedBy).toBeUndefined();
    expect((await svc.engineRequest()).dirs).toEqual([join(userRoot, 'acme')]);
    await svc.setEnabled('acme', 'project', true);
    list = await svc.list();
    expect(list.find((p) => p.scope === 'project')).toMatchObject({ enabled: true, trusted: true });
    expect(list.find((p) => p.scope === 'user')).toMatchObject({ shadowedBy: 'project' });
    expect((await svc.engineRequest()).dirs).toEqual([join(projectRoot, 'acme'), join(userRoot, 'acme')]);
  });

  it('a project install trusts the pack, and the engine request loads it', async () => {
    await svc.install(copyAcme(join(base, 'download/acme')), 'project');
    const host = new PackHost();
    const r = await host.reload(await svc.engineRequest());
    expect(r.loaded.map((m) => m.id)).toEqual(['acme']);
    const list = await svc.list(host.packs());
    expect(list.find((p) => p.id === 'acme')?.kinds).toEqual(['acme/double', 'acme/sum']);
  });

  it('lists a broken folder with its error, and engine load errors on the right row', async () => {
    mkdirSync(join(userRoot, 'junk'), { recursive: true });
    await svc.install(copyAcme(join(base, 'download/acme')), 'user');
    writeFileSync(join(userRoot, 'acme/entry.mjs'), 'throw new Error("broken at load");');
    const host = new PackHost();
    await host.reload(await svc.engineRequest());
    const list = await svc.list(host.packs());
    expect(list.find((p) => p.id === 'junk')).toMatchObject({ manifest: null, enabled: false,
      error: 'This folder has no lfpack.json, so it is not a LabFlow pack.' });
    expect(list.find((p) => p.id === 'acme')).toMatchObject({ enabled: true, error: 'Pack acme could not start: broken at load', kinds: [] });
  });
});

describe('pack protocol', () => {
  it('serves files inside a loaded pack and nothing else', async () => {
    const dirs = { acme: ACME };
    expect(resolvePackAsset('lfpack://acme/ui/Dial.js', dirs)).toBe(join(ACME, 'ui/Dial.js'));
    expect(resolvePackAsset('lfpack://acme/../acme/lfpack.json', dirs)).toBeNull();
    expect(resolvePackAsset('lfpack://acme/ui/%2E%2E/lfpack.json', dirs)).toBeNull();
    expect(resolvePackAsset('lfpack://other/ui/Dial.js', dirs)).toBeNull();
    expect(resolvePackAsset('lfpack://acme/entry.mjs', dirs)).toBe(join(ACME, 'entry.mjs'));
    expect(resolvePackAsset('https://acme/ui/Dial.js', dirs)).toBeNull();
    const handle = makePackProtocolHandler(() => dirs);
    const ok = await handle(new Request('lfpack://acme/ui/Dial.js'));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('text/javascript');
    expect(await ok.text()).toContain('export default function Dial');
    expect((await handle(new Request('lfpack://acme/nope.js'))).status).toBe(404);
  });
});

describe('pack IPC handlers', () => {
  it('install only accepts a folder the user picked in this session, and reloads the engine after changes', async () => {
    const src = copyAcme(join(base, 'download/acme'));
    const reloads: string[][] = [];
    const h = packIpcHandlers(svc, { pickFolder: async () => src, reloadEngine: async (req) => { reloads.push(req.dirs); return []; } });
    expect(Object.keys(h).sort()).toEqual(Object.values(PACK_IPC).sort());
    await expect(h[PACK_IPC.install](join(base, 'elsewhere'), 'user', false)).rejects.toThrow('Pick the pack folder with Install from Folder first.');
    const picked = await h[PACK_IPC.pickFolder]();
    expect(picked).toMatchObject({ ok: true, manifest: { id: 'acme' } });
    await h[PACK_IPC.install](src, 'user', false);
    expect(reloads).toEqual([[join(userRoot, 'acme')]]);
    await expect(h[PACK_IPC.setEnabled]('acme', 'everywhere', true)).rejects.toThrow('Bad pack request.');
    await h[PACK_IPC.setEnabled]('acme', 'user', false);
    expect(reloads).toHaveLength(2);
  });

  it('the install warning text is the brief\'s', () => {
    expect(INSTALL_WARNING).toBe('This pack runs code on your Mac. Install it only from someone you trust.');
  });
});
