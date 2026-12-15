import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProgramDoc, ProjectDoc } from '../shared/model/types';
import { parseProject } from '../shared/model/schema';
import { buildApp, bundleIdFor, enclosingApp, isBuiltApp, reachableFiles, selfAppOf, slug, type BuildDeps } from './builder';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'lf-builder-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const prog = (name: string, nodes: ProgramDoc['diagram']['nodes'] = []): ProgramDoc => ({
  format: 'labflow.program', version: 1, id: name, name, description: '', panel: { width: 100, height: 100, items: [] },
  diagram: { nodes, wires: [], notes: [] }, connector: { inputs: [], outputs: [] }, icon: { text: name, glyph: 'none' },
});
const sub = (id: string, path: string) => ({ id, kind: 'sub', x: 0, y: 0, config: { path } });
const write = (p: string, v: unknown) => {
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, JSON.stringify(v));
};

/** A project: main calls lib/a, a calls lib/deep/b (twice, once inside a loop frame), main makes a Thermocouple object. */
function project(root: string) {
  write(join(root, 'main.lfp'), prog('main', [sub('s1', 'lib/a.lfp'), { id: 'o', kind: 'obj.new', x: 0, y: 0, config: { class: 'cls/Tc.lfclass' } }]));
  write(join(root, 'lib/a.lfp'), prog('a', [sub('s', 'deep/b.lfp'),
    { id: 'L', kind: 'loop.for', x: 0, y: 0, config: {}, frames: [{ id: 'f0', diagram: { nodes: [sub('s2', 'deep/b.lfp')], wires: [], notes: [] } }] }]));
  write(join(root, 'lib/deep/b.lfp'), prog('b'));
  write(join(root, 'unused.lfp'), prog('unused'));
  write(join(root, 'cls/Base.lfclass'), { format: 'labflow.class', version: 1, name: 'Base', parent: null, fields: [], methods: [{ name: 'read', path: 'base-read.lfp', dynamic: true, scope: 'public' }] });
  write(join(root, 'cls/base-read.lfp'), prog('Base.read'));
  write(join(root, 'cls/Tc.lfclass'), { format: 'labflow.class', version: 1, name: 'Tc', parent: 'Base.lfclass', fields: [], methods: [] });
  write(join(root, 'globals/bench.lfglobals'), { format: 'labflow.globals' });
  write(join(root, 'drivers/my-dmm.lfdriver.json'), { id: 'my-dmm' });
  write(join(root, 'packs/mypack/lfpack.json'), { id: 'mypack' });
  write(join(root, 'icon.png'), 'png');
  const proj: ProjectDoc = { format: 'labflow.project', version: 1, name: 'Bench', programs: ['main.lfp', 'unused.lfp'], instruments: [],
    globals: ['globals/bench.lfglobals'],
    builds: [{ name: 'Bench Logger', main: 'main.lfp', icon: 'icon.png', title: 'Bench Logger', packs: ['mypack'], version: '1.2.0' }] };
  write(join(root, 'bench.lfproj'), proj);
  return proj;
}

/** A fake LabFlow.app and a command runner that does ditto as a copy and records everything else. */
function fakeDeps(root: string): BuildDeps & { calls: string[][] } {
  const self = join(root, 'Self', 'LabFlow.app');
  mkdirSync(join(self, 'Contents/Resources/examples'), { recursive: true });
  writeFileSync(join(self, 'Contents/Info.plist'), '<plist/>');
  writeFileSync(join(self, 'Contents/Resources/examples/add-two-numbers.lfp'), '{}');
  const calls: string[][] = [];
  return {
    calls, selfApp: self, projectPath: '', userPacksDir: join(root, 'nopacks'), platform: 'darwin',
    exec: async (cmd, args) => {
      calls.push([cmd, ...args]);
      if (cmd === 'ditto') cpSync(args[0], args[1], { recursive: true });
      if (cmd === 'iconutil') writeFileSync(args[args.indexOf('-o') + 1], 'icns');
    },
  };
}

describe('buildApp', () => {
  it('buildApp output contains lf-app with every reachable subprogram', async () => {
    const root = tmp();
    const proj = project(join(root, 'proj'));
    const deps = { ...fakeDeps(root), projectPath: join(root, 'proj/bench.lfproj') };
    expect(parseProject(readFileSync(deps.projectPath, 'utf8')).ok).toBe(true);
    const app = await buildApp(proj, proj.builds![0], join(root, 'out'), deps);
    expect(app).toBe(join(root, 'out/Bench Logger.app'));
    const lf = join(app, 'Contents/Resources/lf-app');
    for (const f of ['main.lfp', 'lib/a.lfp', 'lib/deep/b.lfp', 'cls/Tc.lfclass', 'cls/Base.lfclass', 'cls/base-read.lfp',
      'globals/bench.lfglobals', 'drivers/my-dmm.lfdriver.json', 'packs/mypack/lfpack.json']) {
      expect(existsSync(join(lf, f)), f).toBe(true);
    }
    expect(existsSync(join(lf, 'unused.lfp'))).toBe(false);
    expect(existsSync(join(app, 'Contents/Resources/examples'))).toBe(false);
    const manifest = JSON.parse(readFileSync(join(lf, 'app.json'), 'utf8'));
    expect(manifest).toMatchObject({ format: 'labflow.app', name: 'Bench Logger', main: 'main.lfp', appVersion: '1.2.0',
      bundleId: 'com.testflowinc.labflow.app.bench-logger', packs: ['packs/mypack'] });
    const plist = join(app, 'Contents/Info.plist');
    expect(deps.calls).toContainEqual(['plutil', '-replace', 'CFBundleIdentifier', '-string', 'com.testflowinc.labflow.app.bench-logger', plist]);
    expect(deps.calls).toContainEqual(['plutil', '-replace', 'CFBundleShortVersionString', '-string', '1.2.0', plist]);
    expect(deps.calls).toContainEqual(['plutil', '-replace', 'CFBundleDisplayName', '-string', 'Bench Logger', plist]);
    expect(readFileSync(join(app, 'Contents/Resources/icon.icns'), 'utf8')).toBe('icns');
    expect(deps.calls.at(-1)).toEqual(['codesign', '--force', '--deep', '--sign', '-', app]);
  });

  it('reachableFiles lists each file once, in call order', async () => {
    const root = tmp();
    project(root);
    const files = await reachableFiles(join(root, 'main.lfp'));
    // reachableFiles gives absolute paths in this OS's form; the app.json manifest stores them with '/' (inside()).
    expect(files.map((f) => relative(root, f).split(sep).join('/'))).toEqual(['main.lfp', 'lib/a.lfp', 'lib/deep/b.lfp', 'cls/Tc.lfclass', 'cls/Base.lfclass', 'cls/base-read.lfp']);
  });

  it('a missing subprogram, a file outside the project and a missing pack are clear errors', async () => {
    const root = tmp();
    const proj = project(join(root, 'proj'));
    const deps = { ...fakeDeps(root), projectPath: join(root, 'proj/bench.lfproj') };
    rmSync(join(root, 'proj/lib/deep/b.lfp'));
    await expect(buildApp(proj, proj.builds![0], join(root, 'out'), deps)).rejects.toThrow(/needs .*lib[\\/]deep[\\/]b\.lfp/);
    write(join(root, 'proj/lib/deep/b.lfp'), prog('b', [sub('x', '../../../outside.lfp')]));
    write(join(root, 'outside.lfp'), prog('outside'));
    await expect(buildApp(proj, proj.builds![0], join(root, 'out'), deps)).rejects.toThrow('is outside the project folder');
    write(join(root, 'proj/lib/deep/b.lfp'), prog('b'));
    await expect(buildApp(proj, { ...proj.builds![0], packs: ['ghost'] }, join(root, 'out'), deps)).rejects.toThrow('The pack "ghost" was not found');
    await expect(buildApp(proj, { ...proj.builds![0], version: 'v1' }, join(root, 'out'), deps)).rejects.toThrow('must look like 1.0.0');
  });

  it('a build name or pack id from the project file cannot leave the output folder', async () => {
    const root = tmp();
    const proj = project(join(root, 'proj'));
    const deps = { ...fakeDeps(root), projectPath: join(root, 'proj/bench.lfproj') };
    // The build replaces <outDir>/<name>.app with rm -rf: a name with .. or a slash would remove something else.
    write(join(root, 'victim.app/keep.txt'), 'keep');
    for (const name of ['../victim', 'a/b', '..', '.']) {
      await expect(buildApp(proj, { ...proj.builds![0], name }, join(root, 'out'), deps), name).rejects.toThrow('cannot contain');
    }
    expect(existsSync(join(root, 'victim.app/keep.txt'))).toBe(true);
    await expect(buildApp(proj, { ...proj.builds![0], packs: ['../../x'] }, join(root, 'out'), deps)).rejects.toThrow('is not a pack id');
  });

  it('Windows: copies the installed LabFlow folder, renames the executable, puts lf-app in resources', async () => {
    const root = tmp();
    const proj = project(join(root, 'proj'));
    const self = join(root, 'Programs', 'LabFlow');
    write(join(self, 'LabFlow.exe'), 'exe');
    write(join(self, 'resources/app.asar'), 'asar');
    write(join(self, 'resources/examples/add-two-numbers.lfp'), {});
    write(join(self, 'resources/node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node'), 'koffi');
    const calls: string[][] = [];
    const deps: BuildDeps = { selfApp: self, projectPath: join(root, 'proj/bench.lfproj'), userPacksDir: join(root, 'nopacks'), platform: 'win32',
      exec: async (cmd, args) => { calls.push([cmd, ...args]); } };
    const app = await buildApp(proj, proj.builds![0], join(root, 'out'), deps);
    expect(app).toBe(join(root, 'out', 'Bench Logger'));
    expect(existsSync(join(app, 'Bench Logger.exe'))).toBe(true);
    expect(existsSync(join(app, 'LabFlow.exe'))).toBe(false);
    expect(existsSync(join(self, 'LabFlow.exe'))).toBe(true);
    const lf = join(app, 'resources/lf-app');
    for (const f of ['main.lfp', 'lib/a.lfp', 'lib/deep/b.lfp', 'cls/Tc.lfclass', 'packs/mypack/lfpack.json']) expect(existsSync(join(lf, f)), f).toBe(true);
    expect(JSON.parse(readFileSync(join(lf, 'app.json'), 'utf8'))).toMatchObject({ main: 'main.lfp', name: 'Bench Logger', appVersion: '1.2.0' });
    expect(existsSync(join(app, 'resources/examples'))).toBe(false);
    expect(existsSync(join(app, 'resources/node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node'))).toBe(true);
    // No Mac tools on Windows: no ditto, plutil, sips or codesign.
    expect(calls).toEqual([]);
    expect(await isBuiltApp(app)).toBe(true);
    // Windows refuses these names; the output folder cannot be inside the LabFlow being copied.
    for (const name of ['CON', 'nul.txt', 'a?b', 'trailing.', 'a|b']) {
      await expect(buildApp(proj, { ...proj.builds![0], name }, join(root, 'out'), deps), name).rejects.toThrow('cannot be used on Windows');
    }
    await expect(buildApp(proj, proj.builds![0], join(self, 'apps'), deps)).rejects.toThrow('Choose an output folder outside');
  });

  it('the running LabFlow to copy: the .app on the Mac, the executable folder on Windows', () => {
    expect(selfAppOf({ platform: 'darwin', execPath: '/Applications/LabFlow.app/Contents/MacOS/LabFlow', appPath: '/Applications/LabFlow.app/Contents/Resources/app.asar', packaged: true }))
      .toBe('/Applications/LabFlow.app');
    expect(selfAppOf({ platform: 'win32', execPath: 'C:\\Users\\me\\AppData\\Local\\Programs\\LabFlow\\LabFlow.exe', appPath: 'x', packaged: true }))
      .toBe('C:\\Users\\me\\AppData\\Local\\Programs\\LabFlow');
    expect(() => selfAppOf({ platform: 'win32', execPath: 'C:\\node.exe', appPath: 'x', packaged: false })).toThrow('not an installed copy');
  });

  it('names, bundle ids and the running bundle', () => {
    expect(slug('Bench Logger 2!')).toBe('bench-logger-2');
    expect(bundleIdFor('Bench Logger')).toBe('com.testflowinc.labflow.app.bench-logger');
    expect(enclosingApp('/Applications/LabFlow.app/Contents/Resources/app.asar')).toBe('/Applications/LabFlow.app');
    expect(() => enclosingApp('/repo')).toThrow('not running from an .app bundle');
  });
});
