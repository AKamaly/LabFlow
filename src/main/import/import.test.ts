import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { compile } from '../../engine/compile';
import { fullRegistry } from '../../interop/fidelity';
import { PROTECTED_MESSAGE } from '../../interop/vi';
import type { DecodedVi } from '../../interop/decoded';
import { FakeClock } from '../../engine/registry';
import { run } from '../../engine/scheduler';
import { memIO } from '../../engine/test-fixtures';
import { parseProgram, parseProject } from '../../shared/model/schema';
import type { ProgramDoc } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import { makeZip } from '../../../test/fixtures/interop/make-zip';
import { ctl, dia, F64, fn, ind, k, SYNTHETIC_SUITE, subvi, term, vi, w } from '../../../test/fixtures/interop/synthetic-vis';
import { importFromLabview, NO_LICENCE_MESSAGE, readerPath, readPackageLicence, type ImportOptions } from './index';
import { MAX_ITEM_DEPTH, parseItems, type LibraryXmlProfile } from './items';
import { readZip, ZipError } from './package';

// Synthetic sources only. A ".vi" here is our own JSON text holding a decoded model, read by a test decoder; the
// XML files are our own, and the XML profile reads attributes we made up for these tests (Scope, Parent,
// PrivateData, Dynamic). No NI file is used.
const SYN = 'synthetic-decoded-vi';
const viFile = (v: DecodedVi) => JSON.stringify({ [SYN]: v });
const decoder: ImportOptions['decoder'] = (bytes) => {
  const text = new TextDecoder().decode(bytes);
  if (text === 'PROTECTED') throw new Error(PROTECTED_MESSAGE);
  const parsed = JSON.parse(text) as Record<string, DecodedVi>;
  if (!parsed[SYN]) throw new Error('Not a LabVIEW resource file');
  return parsed[SYN];
};
const xml: LibraryXmlProfile = {
  id: 'test',
  itemScope: (item) => (item.attrs.Scope as 'private' | undefined) ?? 'public',
  classInfo: (text) => {
    const a = /<LVClass\b([^>]*)>/.exec(text)?.[1] ?? '';
    const get = (k: string) => new RegExp(`${k}="([^"]*)"`).exec(a)?.[1];
    return { parent: get('Parent'), privateData: get('PrivateData'), dynamic: get('Dynamic')?.split(',') };
  },
};
// Our JSON stand-ins are not resource files, so they say their protection themselves (final review I7).
const protection: ImportOptions['protection'] = (bytes) => (new TextDecoder().decode(bytes) === 'PROTECTED' ? 'protected' : 'unprotected');
const opts: ImportOptions = { decoder, xml, protection };

const POINT: DataType = { k: 'record', fields: [{ name: 'x', type: F64 }, { name: 'y', type: F64 }] };
const SENSOR: DataType = { k: 'record', fields: [{ name: 'offset', type: F64 }] };
const byCase = (n: string) => SYNTHETIC_SUITE.find((c) => c.name === n)!.vis[0];

const main = vi('Main.vi', [ctl('p'), ctl('pt', POINT, { typedef: 'Point.ctl' }), ind('r'), ind('pt out', POINT)],
  dia([term('p'), term('pt'), subvi('sq', 'Math.lvlib:Square.vi', [F64], [F64]),
    subvi('rd', 'Thermo.lvclass:Read.vi', [F64], [F64], { dynamicDispatch: true }), term('r'), term('pt out')],
  [w('p/value', 'sq/in:0'), w('sq/out:0', 'rd/in:0'), w('rd/out:0', 'r/value'), w('pt/value', 'pt out/value')]), { in: ['p'], out: ['r'] });
const square = vi('Square.vi', [ctl('in'), ind('out')],
  dia([term('in'), fn('m', 'Multiply', [F64, F64], [F64]), term('out')], [w('in/value', 'm/in:0'), w('in/value', 'm/in:1'), w('m/out:0', 'out/value')]),
  { in: ['in'], out: ['out'] });
const helper = vi('Helper.vi', [ctl('a'), ind('b')], dia([term('a'), fn('n', 'Negate', [F64], [F64]), term('b')],
  [w('a/value', 'n/in:0'), w('n/out:0', 'b/value')]), { in: ['a'], out: ['b'] });
const readWith = (add: number) => vi('Read.vi', [ctl('x'), ind('y')],
  dia([term('x'), k('c', F64, add), fn('a', 'Add', [F64, F64], [F64]), term('y')], [w('x/value', 'a/in:0'), w('c/value', 'a/in:1'), w('a/out:0', 'y/value')]),
  { in: ['x'], out: ['y'] });
const typedefVi = (name: string, type: DataType) => vi(name, [ctl('value', type, { style: 'cluster' })], dia([], []));

const LVPROJ = `<?xml version='1.0' encoding='UTF-8'?>
<Project Type="Project" LVVersion="0">
  <Item Name="My Computer" Type="My Computer">
    <Item Name="Main.vi" Type="VI" URL="Main.vi"/>
    <Item Name="Examples" Type="Folder">
      <Item Name="Add Two.vi" Type="VI" URL="examples/Add Two.vi"/>
      <Item Name="Scale.vi" Type="VI" URL="examples/Scale.vi"/>
      <Item Name="Strings.vi" Type="VI" URL="examples/Strings.vi"/>
      <Item Name="Case Text.vi" Type="VI" URL="examples/Case Text.vi"/>
      <Item Name="For Sum.vi" Type="VI" URL="examples/For Sum.vi"/>
      <Item Name="Paced Loop.vi" Type="VI" URL="examples/Paced Loop.vi"/>
    </Item>
    <Item Name="Locked.vi" Type="VI" URL="Locked.vi"/>
    <Item Name="Point.ctl" Type="VI" URL="Point.ctl"/>
    <Item Name="Math.lvlib" Type="Library" URL="Math/Math.lvlib"/>
    <Item Name="Sensor.lvclass" Type="LVClass" URL="Sensor/Sensor.lvclass"/>
    <Item Name="Thermo.lvclass" Type="LVClass" URL="Thermo/Thermo.lvclass"/>
    <Item Name="Dependencies" Type="Dependencies">
      <Item Name="vendor_support.vi" Type="VI" URL="vendor_support.vi"/>
    </Item>
  </Item>
</Project>`;
const LVLIB = `<Library><Item Name="Square.vi" Type="VI" URL="Square.vi"/><Item Name="Helper.vi" Type="VI" URL="Helper.vi" Scope="private"/></Library>`;
const SENSOR_CLASS = `<LVClass PrivateData="Sensor Data.ctl" Dynamic="Read.vi"><Item Name="Sensor Data.ctl" Type="VI" URL="Sensor Data.ctl"/><Item Name="Read.vi" Type="VI" URL="Read.vi"/></LVClass>`;
const THERMO_CLASS = `<LVClass Parent="Sensor.lvclass" Dynamic="Read.vi"><Item Name="Read.vi" Type="VI" URL="Read.vi"/></LVClass>`;

async function writeAll(dir: string, files: Record<string, string>): Promise<void> {
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, rel)), { recursive: true });
    await writeFile(join(dir, rel), text);
  }
}

async function fixtureProject(dir: string): Promise<string> {
  await writeAll(dir, {
    'Rig.lvproj': LVPROJ,
    'Main.vi': viFile(main),
    'examples/Add Two.vi': viFile(byCase('add-two')),
    'examples/Scale.vi': viFile(byCase('scale')),
    'examples/Strings.vi': viFile(byCase('strings')),
    'examples/Case Text.vi': viFile(byCase('case-text')),
    'examples/For Sum.vi': viFile(byCase('for-sum')),
    'examples/Paced Loop.vi': viFile(byCase('unmapped-function')),
    'Locked.vi': 'PROTECTED',
    'Point.ctl': viFile(typedefVi('Point.ctl', POINT)),
    'Math/Math.lvlib': LVLIB,
    'Math/Square.vi': viFile(square),
    'Math/Helper.vi': viFile(helper),
    'Sensor/Sensor.lvclass': SENSOR_CLASS,
    'Sensor/Sensor Data.ctl': viFile(typedefVi('Sensor Data.ctl', SENSOR)),
    'Sensor/Read.vi': viFile(readWith(0)),
    'Thermo/Thermo.lvclass': THERMO_CLASS,
    'Thermo/Read.vi': viFile(readWith(1)),
  });
  return join(dir, 'Rig.lvproj');
}

async function loadPrograms(outDir: string, files: string[]): Promise<Map<string, ProgramDoc>> {
  const docs = new Map<string, ProgramDoc>();
  for (const f of files) {
    const r = parseProgram(await readFile(join(outDir, f), 'utf8'));
    expect(r.ok, f).toBe(true);
    if (r.ok) docs.set(join(outDir, f), r.doc);
  }
  return docs;
}

const json = async (p: string) => JSON.parse(await readFile(p, 'utf8'));

describe('import source paths on Windows', () => {
  it('the readers get forward slashes, so their posix dirname and basename work on a C:\\ path', () => {
    expect(readerPath('C:\\Rigs\\Bench\\Rig.lvproj', '\\')).toBe('C:/Rigs/Bench/Rig.lvproj');
    expect(readerPath('/Users/a/Rig.lvproj', '/')).toBe('/Users/a/Rig.lvproj');
  });
});

describe('import from LabVIEW', () => {
  let dir = '';
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = '';
  });

  it('a project with 10+ VIs, a typedef, a class with an override and a library imports, compiles and runs', async () => {
    dir = await mkdtemp(join(tmpdir(), 'lf-import66-'));
    const res = await importFromLabview(await fixtureProject(dir), opts);

    expect(res.programs).toEqual(['Main.lfp', 'Add Two.lfp', 'Scale.lfp', 'Strings.lfp', 'Case Text.lfp', 'For Sum.lfp', 'Paced Loop.lfp',
      'Locked.lfp', 'Math/Square.lfp', 'Math/Helper.lfp', 'Sensor/Read.lfp', 'Thermo/Read.lfp']);
    expect(parseProject(await readFile(res.projectPath, 'utf8')).ok).toBe(true);

    // Every program compiles with the real compiler, except the known placeholder in Paced Loop.
    const docs = await loadPrograms(res.outDir, res.programs);
    for (const [path] of docs) {
      const c = compile(path, (p) => docs.get(p), fullRegistry());
      if (path.endsWith('Paced Loop.lfp')) {
        expect(c.ok).toBe(false);
        if (!c.ok) expect(c.errors.every((e) => e.message.includes('was not translated'))).toBe(true);
      } else {
        expect(c.ok ? [] : c.errors.map((e) => e.message), path).toEqual([]);
      }
    }

    // Main calls the library's Square and the child class's Read override: r = 3 * 3 + 1.
    const mainPath = join(res.outDir, 'Main.lfp');
    const mainDoc = docs.get(mainPath)!;
    expect(mainDoc.diagram.nodes.filter((n) => n.kind === 'sub').map((n) => n.config.path)).toEqual(['Math/Square.lfp', 'Thermo/Read.lfp']);
    const c = compile(mainPath, (p) => docs.get(p), fullRegistry());
    if (!c.ok) throw new Error('Main did not compile');
    const io = memIO({ p: 3 });
    expect((await run(c.graph, io, 'r1', { clock: new FakeClock(0) }).done).status).toBe('ok');
    expect(io.indicator('r', mainPath)).toBe(10);

    // Typedef.
    expect(await json(join(res.outDir, 'Point.lftype'))).toEqual({ format: 'labflow.type', version: 1, name: 'Point', type: POINT,
      control: { kind: 'record', props: {} } });
    expect(mainDoc.panel.items.find((i) => i.label === 'pt')!.props.typedef).toBe('Point.lftype');

    // Classes: the override keeps dynamic dispatch and points at its parent.
    expect(await json(join(res.outDir, 'Sensor/Sensor.lfclass'))).toEqual({ format: 'labflow.class', version: 1, name: 'Sensor', parent: null,
      fields: [{ name: 'offset', type: F64, private: true }], methods: [{ name: 'Read', path: 'Read.lfp', dynamic: true, scope: 'public' }] });
    expect(await json(join(res.outDir, 'Thermo/Thermo.lfclass'))).toEqual({ format: 'labflow.class', version: 1, name: 'Thermo',
      parent: '../Sensor/Sensor.lfclass', fields: [], methods: [{ name: 'Read', path: 'Read.lfp', dynamic: true, scope: 'public' }] });

    // Library: a folder with access scope kept.
    expect(await json(join(res.outDir, 'Math/Math.lflib.json'))).toEqual({ format: 'labflow.library', version: 1, name: 'Math',
      items: [{ path: 'Square.lfp', scope: 'public' }, { path: 'Helper.lfp', scope: 'private' }] });

    // Report.
    const report = await readFile(res.reportPath, 'utf8');
    expect(report).toContain('12 program(s): 11 translated, 1 bridge-only stub(s). 2 typedef(s), 2 class(es), 1 library.');
    expect(report).toContain('| Main.vi | Main.lfp | partial |');
    expect(report).toContain('| Add Two.vi | Add Two.lfp | close |');
    expect(report).toContain('- Wait Until Next ms Multiple (in 1 program)');
    expect(report).toContain('## Bridge-only stubs (1)');
    expect(report).toContain(`- Locked.vi -> Locked.lfp: ${PROTECTED_MESSAGE}`);
    expect(report).toContain('dynamic dispatch call runs this class');
    expect(report).toContain('LabVIEW is a trademark of National Instruments.');
    expect(report).not.toContain('—');
    expect(report).not.toContain('vendor_support');
    const locked = docs.get(join(res.outDir, 'Locked.lfp'))!;
    expect(locked.description).toContain('Bridge-only stub');
  });

  it('without the format profile every VI becomes a bridge-only stub and the report says why', async () => {
    dir = await mkdtemp(join(tmpdir(), 'lf-import66-'));
    const res = await importFromLabview(await fixtureProject(dir));
    const report = await readFile(res.reportPath, 'utf8');
    expect(report).toContain('12 program(s): 0 translated, 12 bridge-only stub(s).');
    expect(report).toContain('Not a LabVIEW resource file');
    expect(report).toContain('access scope is not read yet');
    expect(report).toContain('parent, private data and dynamic dispatch are not read yet');
  });

  // Final review I7: a decoder never sees a VI whose protection is not proven off.
  it('checks protection before any decoder, and treats unknown as protected', async () => {
    dir = await mkdtemp(join(tmpdir(), 'lf-imp-'));
    await writeFile(join(dir, 'Only.vi'), viFile(byCase('add-two')));
    const seen: string[] = [];
    const spy: ImportOptions['decoder'] = (bytes, name) => {
      seen.push(name);
      return decoder!(bytes, name);
    };
    for (const status of ['protected', 'unknown'] as const) {
      const res = await importFromLabview(join(dir, 'Only.vi'), { decoder: spy, protection: () => status, outDir: join(dir, `out-${status}`) });
      expect(res.plan.rows[0].fidelity).toBe('bridge-only');
    }
    // No protection hook: the profile's check runs, and these bytes are not a resource file, so it is refused too.
    await importFromLabview(join(dir, 'Only.vi'), { decoder: spy, outDir: join(dir, 'out-none') });
    expect(seen).toEqual([]);
    await importFromLabview(join(dir, 'Only.vi'), { decoder: spy, protection: () => 'unprotected', outDir: join(dir, 'out-ok') });
    expect(seen).toEqual(['Only.vi']);
  });

  // Items stay inside the imported folder, and a deeply nested item tree gives a plain message.
  it('reads project items only inside the folder being imported, and refuses a too-deep item tree', async () => {
    dir = await mkdtemp(join(tmpdir(), 'lf-imp-'));
    const outside = join(dir, 'outside');
    await mkdir(join(dir, 'proj'), { recursive: true });
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, 'Far.vi'), viFile(byCase('add-two')));
    await writeFile(join(dir, 'proj', 'P.lvproj'), `<Project><Item Name="My Computer" Type="My Computer"><Item Name="Far.vi" Type="VI" URL="../outside/Far.vi"/></Item></Project>`);
    const res = await importFromLabview(join(dir, 'proj', 'P.lvproj'), { ...opts, outDir: join(dir, 'out') });
    expect(res.plan.rows.every((r) => r.fidelity === 'bridge-only')).toBe(true);
    const deep = '<Item Name="a" Type="Folder">'.repeat(MAX_ITEM_DEPTH + 5) + '</Item>'.repeat(MAX_ITEM_DEPTH + 5);
    expect(() => parseItems(deep)).toThrow(`more than ${MAX_ITEM_DEPTH} deep`);
  });

  it('a licensed open-source package imports with its licence saved', async () => {
    dir = await mkdtemp(join(tmpdir(), 'lf-import66-'));
    const zip = makeZip({
      'LICENSE.txt': 'BSD 3-Clause License\nCopyright (c) the authors',
      'source/Math.lvlib': LVLIB,
      'source/Square.vi': viFile(square),
      'source/Helper.vi': viFile(helper),
      'source/Extra.vi': viFile(byCase('add-two')),
    }, { deflate: true });
    await writeFile(join(dir, 'tidy-math.vip'), zip);
    expect(readPackageLicence(zip)).toContain('BSD 3-Clause');
    const res = await importFromLabview(join(dir, 'tidy-math.vip'), opts);
    expect(await readFile(join(res.outDir, 'LICENSES', 'tidy-math.txt'), 'utf8')).toBe('BSD 3-Clause License\nCopyright (c) the authors\n');
    expect(res.programs).toEqual(['Math/Square.lfp', 'Math/Helper.lfp', 'Extra.lfp']);
    const docs = await loadPrograms(res.outDir, res.programs);
    for (const [path] of docs) expect(compile(path, (p) => docs.get(p), fullRegistry()).ok, path).toBe(true);
    expect(await readFile(res.reportPath, 'utf8')).toContain('- tidy-math: saved as LICENSES/tidy-math.txt');
  });

  it('a package without a licence is refused', async () => {
    dir = await mkdtemp(join(tmpdir(), 'lf-import66-'));
    const zip = makeZip({ 'source/Square.vi': viFile(square) });
    await writeFile(join(dir, 'nolicence.ogp'), zip);
    await expect(importFromLabview(join(dir, 'nolicence.ogp'), opts)).rejects.toThrow(NO_LICENCE_MESSAGE);
    expect(() => readPackageLicence(zip)).toThrow(NO_LICENCE_MESSAGE);
    expect(NO_LICENCE_MESSAGE).toBe('This package has no licence file. LabFlow imports only packages whose licence you can show.');
    expect(await readdir(dir)).toEqual(['nolicence.ogp']);
  });

  it('single sources: a .vi, a .ctl and a .lvclass; a .llb waits for the format profile', async () => {
    dir = await mkdtemp(join(tmpdir(), 'lf-import66-'));
    await writeAll(dir, { 'One.vi': viFile(byCase('add-two')), 'Point.ctl': viFile(typedefVi('Point.ctl', POINT)), 'Thing.llb': 'not a resource' });
    const one = await importFromLabview(join(dir, 'One.vi'), opts);
    expect(one.programs).toEqual(['One.lfp']);
    const ctlRes = await importFromLabview(join(dir, 'Point.ctl'), opts);
    expect(ctlRes.plan.files.has('Point.lftype')).toBe(true);
    await expect(importFromLabview(join(dir, 'Thing.llb'), opts)).rejects.toThrow('Not a LabVIEW resource file');
    await expect(importFromLabview(join(dir, 'notes.txt'), opts)).rejects.toThrow('LabFlow cannot import notes.txt');
  });

  it('reads item trees and refuses damaged zips', () => {
    const items = parseItems(LVLIB);
    expect(items.map((i) => [i.name, i.url, i.attrs.Scope])).toEqual([['Square.vi', 'Square.vi', undefined], ['Helper.vi', 'Helper.vi', 'private']]);
    expect(() => readZip(new Uint8Array(10))).toThrow(ZipError);
    const zip = makeZip({ 'a.txt': 'hello' });
    expect(() => readZip(zip.subarray(0, zip.length - 30))).toThrow(ZipError);
    expect(new TextDecoder().decode(readZip(makeZip({ 'd/a.txt': 'hi' }, { deflate: true })).get('d/a.txt'))).toBe('hi');
    expect(() => readZip(makeZip({ '../evil.vi': 'x' }))).toThrow('unsafe path');
    // Final review I5: entries that share one stored stream, a total budget and an entry cap.
    const two = makeZip({ 'a.txt': 'aaaa', 'b.txt': 'bbbb' }, { deflate: true });
    const dv = new DataView(two.buffer, two.byteOffset, two.byteLength);
    const eocd = two.length - 22;
    const cd = dv.getUint32(eocd + 16, true);
    const second = cd + 46 + 'a.txt'.length;
    dv.setUint32(second + 42, 0, true); // b.txt now points at a.txt's local header
    expect(() => readZip(two)).toThrow('overlaps');
    expect(() => readZip(makeZip({ 'a.txt': 'x'.repeat(600), 'b.txt': 'y'.repeat(600) }, { deflate: true }), { total: 1000 })).toThrow('more than LabFlow imports');
    expect(() => readZip(makeZip({ 'a.txt': 'a', 'b.txt': 'b', 'c.txt': 'c' }), { entries: 2 })).toThrow('at most 2');
  });
});
