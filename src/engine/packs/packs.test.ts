import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe as group, expect, it } from 'vitest';
import { catalogPorts, describe, describeControls } from '../../shared/catalog';
import { NodeRegistry, parseConfig } from '../registry';
import { makeCtx } from '../nodes/test-helpers';
import { registerAll } from '../nodes';
import {
  ControlRegistry, CORE_MANIFEST, corePack, definePack, loadPacks, PackHost, parseManifest, registerBundledPack, registerCorePack,
} from './index';

const here = dirname(fileURLToPath(import.meta.url));
const ACME = resolve(here, 'fixtures/acme');

const tmpRoots: string[] = [];
afterAll(() => { for (const d of tmpRoots) rmSync(d, { recursive: true, force: true }); });
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'lf-packs-'));
  tmpRoots.push(d);
  return d;
}

const baseManifest = (id: string) => ({
  id, name: `${id} pack`, version: '1.0.0', engineApi: 1, entry: 'entry.mjs', description: 'Test pack.', author: 'Tests', permissions: [] as string[],
});

/** Writes a pack folder with a manifest and an entry module, and returns its path. */
function makePack(root: string, folder: string, manifest: Record<string, unknown>, entry: string): string {
  const dir = join(root, folder);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'lfpack.json'), JSON.stringify(manifest));
  if (typeof manifest.entry === 'string') writeFileSync(join(dir, manifest.entry), entry);
  return dir;
}

const nodeSrc = (kind: string, extra = '') => `{ kind: '${kind}', title: 'T ${kind}', category: 'Math', aliases: [], glyph: 'T',
  inputs: [{ id: 'x', label: 'x', type: { k: 'f64' } }], outputs: [{ id: 'y', label: 'y', type: { k: 'f64' } }],
  effects: 'pure', doc: 'A test node for the pack loader.', evaluate: (i) => ({ y: i.x }) ${extra} }`;
const entryWith = (...nodes: string[]) => `export default { nodes: [${nodes.join(', ')}] };`;

const A5 = `num.add num.sub num.mul num.div num.quotRem num.inc num.dec num.neg num.abs num.round num.sqrt num.pow num.min num.max num.random
bool.and bool.or bool.xor bool.not cmp.eq cmp.ne cmp.gt cmp.ge cmp.lt cmp.le cmp.inRange cmp.select
str.concat str.length str.format str.parseNumber str.fromNumber str.split str.replace str.upper str.lower str.trim str.match
arr.build arr.index arr.subset arr.length arr.init arr.insert arr.delete arr.sort arr.reverse arr.minMax arr.sum arr.mean arr.stdev
rec.bundle rec.unbundle err.make err.merge err.clear err.text time.wait time.tick time.now time.format
file.writeText file.readText file.appendCsvRow file.readCsv path.build path.split
instr.open instr.write instr.read instr.query instr.queryNumber instr.clear instr.close instr.find
sig.sine sig.square sig.noise sig.stats sig.fft rpt.new rpt.heading rpt.text rpt.measurement rpt.table rpt.save`.split(/\s+/);

function hasFunction(v: unknown, seen = new Set<unknown>()): boolean {
  if (typeof v === 'function') return true;
  if (!v || typeof v !== 'object' || seen.has(v)) return false;
  seen.add(v);
  return Object.values(v).some((x) => hasFunction(x, seen));
}

group('loadPacks (brief)', () => {
  it('loads a pack folder and namespaces its kinds', async () => {
    const reg = new NodeRegistry();
    const r = await loadPacks([ACME], reg);
    expect(r.failed).toEqual([]);
    expect(r.loaded.map((m) => m.id)).toEqual(['acme']);
    const def = reg.get('acme/double');
    expect(def?.title).toBe('Double');
    expect(reg.get('double')).toBeUndefined();
    expect(reg.packOf('acme/double')).toBe('acme');
    const cfg = parseConfig(def!, {});
    expect(cfg.ok && def!.evaluate({ x: 21 }, makeCtx(), cfg.config)).toEqual({ y: 42 });
  });

  it('reports a pack with engineApi 2 as failed with a reason', async () => {
    const root = tmp();
    const dir = makePack(root, 'future', { ...baseManifest('future'), engineApi: 2 }, 'throw new Error("must not be imported");');
    const reg = new NodeRegistry();
    const r = await loadPacks([dir], reg);
    expect(r.loaded).toEqual([]);
    expect(r.failed).toEqual([{ dir, error: 'Pack future needs LabFlow engine API 2. This LabFlow supports API 1. Update LabFlow, or install a version of the pack made for API 1.' }]);
  });

  it('project pack wins a kind clash and the user pack is listed as failed', async () => {
    const project = makePack(tmp(), 'acme', baseManifest('acme'), entryWith(nodeSrc('double', ", doc: 'The project copy of the double node.'")));
    const user = makePack(tmp(), 'acme', baseManifest('acme'), entryWith(nodeSrc('double', ", doc: 'The user copy of the double node.'")));
    const reg = new NodeRegistry();
    const r = await loadPacks([project, user], reg);
    expect(r.loaded.map((m) => m.id)).toEqual(['acme']);
    expect(reg.get('acme/double')?.doc).toBe('The project copy of the double node.');
    expect(r.failed).toHaveLength(1);
    expect(r.failed[0].dir).toBe(user);
    expect(r.failed[0].error).toBe(`Pack acme is already loaded from ${project}, which takes priority. This copy was skipped.`);
  });

  it('describe() carries no functions and a JSON Schema for config', async () => {
    const reg = new NodeRegistry();
    registerCorePack(reg);
    await loadPacks([ACME], reg);
    const metas = describe(reg);
    expect(metas.length).toBe(reg.list().length);
    expect(hasFunction(metas)).toBe(false);
    expect(structuredClone(metas)).toEqual(metas);
    const double = metas.find((m) => m.kind === 'acme/double')!;
    expect(double).toMatchObject({ pack: 'acme', title: 'Double', category: 'Math', effects: 'pure', glyph: 'x2',
      inputs: [{ id: 'x', label: 'x', type: { k: 'f64' } }] });
    expect(double.configSchema).toMatchObject({ type: 'object', properties: { factor: { type: 'number', default: 2 } } });
    const sum = metas.find((m) => m.kind === 'acme/sum')!;
    expect(sum.inputs).toBe('dynamic');
    expect(metas.find((m) => m.kind === 'num.add')!.pack).toBe('core');
    expect(metas.find((m) => m.kind === 'num.add')!.configSchema).toEqual({});
  });

  it('core pack registers every A5 kind', () => {
    const reg = new NodeRegistry();
    const manifest = registerCorePack(reg);
    expect(manifest).toEqual(CORE_MANIFEST);
    expect(A5.filter((k) => !reg.get(k))).toEqual([]);
    expect(reg.list().every((d) => reg.packOf(d.kind) === 'core')).toBe(true);
    // Same code: the core pack is exactly what registerAll registers, unprefixed.
    const direct = new NodeRegistry();
    registerAll(direct);
    expect(reg.list().map((d) => d.kind).sort()).toEqual(direct.list().map((d) => d.kind).sort());
    // Core defs are registered as they are, not wrapped.
    expect(reg.get('num.add')).toBe(corePack().nodes.find((d) => d.kind === 'num.add'));
  });
});

group('manifest', () => {
  it('names the first bad field', () => {
    expect(parseManifest({ ...baseManifest('acme'), version: 'one' })).toEqual({ ok: false,
      error: 'lfpack.json: version: use a version like 1.0.0' });
    expect(parseManifest({ ...baseManifest('Acme Co') })).toEqual({ ok: false,
      error: 'lfpack.json: id: use 2 to 40 lowercase letters, digits or dashes, starting with a letter' });
    expect(parseManifest({ ...baseManifest('acme'), permissions: ['camera'] })).toMatchObject({ ok: false });
    expect(parseManifest({ ...baseManifest('core') })).toEqual({ ok: false, error: 'lfpack.json: id: "core" is reserved for the built-in nodes' });
  });
  it('accepts a valid manifest and keeps only known fields', () => {
    const r = parseManifest({ ...baseManifest('acme'), permissions: ['files', 'instruments'], homepage: 'x' });
    expect(r).toEqual({ ok: true, manifest: { ...baseManifest('acme'), permissions: ['files', 'instruments'] } });
  });
  it('a missing lfpack.json fails the folder', async () => {
    const dir = join(tmp(), 'empty');
    mkdirSync(dir);
    const r = await loadPacks([dir], new NodeRegistry());
    expect(r.failed).toEqual([{ dir, error: 'This folder has no lfpack.json, so it is not a LabFlow pack.' }]);
  });
});

group('isolation', () => {
  it('a pack whose entry throws is failed, registers nothing, and other packs still load', async () => {
    const root = tmp();
    const bad = makePack(root, 'bad', baseManifest('bad'), 'throw new Error("boom at load");');
    const reg = new NodeRegistry();
    const r = await loadPacks([bad, ACME], reg);
    expect(r.failed).toEqual([{ dir: bad, error: 'Pack bad could not start: boom at load' }]);
    expect(r.loaded.map((m) => m.id)).toEqual(['acme']);
  });

  it('registration is all or nothing: one bad node fails the whole pack', async () => {
    const dir = makePack(tmp(), 'half', baseManifest('half'), entryWith(nodeSrc('good'), nodeSrc('bad', ", category: 'Nope'")));
    const reg = new NodeRegistry();
    const r = await loadPacks([dir], reg);
    expect(r.failed[0].error).toBe('Pack half: node half/bad: category "Nope" is not a LabFlow category.');
    expect(reg.get('half/good')).toBeUndefined();
  });

  it('a kind in another pack\'s namespace is refused', async () => {
    const dir = makePack(tmp(), 'sly', baseManifest('sly'), entryWith(nodeSrc('acme/double')));
    const r = await loadPacks([dir], new NodeRegistry());
    expect(r.failed[0].error).toBe('Pack sly: node acme/double: kinds must start with "sly/".');
  });

  it('an instrument node needs the instruments permission', async () => {
    const dir = makePack(tmp(), 'meter', baseManifest('meter'), entryWith(nodeSrc('read', ", effects: 'instrument'")));
    const r = await loadPacks([dir], new NodeRegistry());
    expect(r.failed[0].error).toBe('Pack meter: node meter/read has effects "instrument", which needs the "instruments" permission in lfpack.json.');
  });

  it('without the instruments permission, ctx.sessions refuses at run time', async () => {
    const dir = makePack(tmp(), 'sneak', baseManifest('sneak'),
      entryWith(nodeSrc('open', ", evaluate: async (i, ctx) => ({ y: await ctx.sessions.open('SIM::dmm') })")));
    const reg = new NodeRegistry();
    await loadPacks([dir], reg);
    const opened: string[] = [];
    const ctx = makeCtx({ sessions: { open: async (r: string) => { opened.push(r); return 's1'; } } as never });
    await expect(reg.get('sneak/open')!.evaluate({ x: 1 }, ctx, {})).rejects.toThrow('Pack sneak does not have the "instruments" permission.');
    expect(opened).toEqual([]);
  });

  it('with the instruments permission, ctx.sessions passes through', async () => {
    const dir = makePack(tmp(), 'meter', { ...baseManifest('meter'), permissions: ['instruments'] },
      entryWith(nodeSrc('open', ", effects: 'instrument', evaluate: async (i, ctx) => ({ y: await ctx.sessions.open('SIM::dmm') })")));
    const reg = new NodeRegistry();
    expect((await loadPacks([dir], reg)).failed).toEqual([]);
    const ctx = makeCtx({ sessions: { open: async () => 's1' } as never });
    expect(await reg.get('meter/open')!.evaluate({ x: 1 }, ctx, {})).toEqual({ y: 's1' });
  });

  it('a thrown non-Error from a pack node becomes an Error naming the node', async () => {
    const reg = new NodeRegistry();
    await loadPacks([makePack(tmp(), 'xx', baseManifest('xx'), entryWith(nodeSrc('throws', ", evaluate: () => { throw 'plain string'; }")))], reg);
    expect(() => reg.get('xx/throws')!.evaluate({}, makeCtx(), {})).toThrow('xx/throws: plain string');
  });

  it('definePack returns its argument unchanged', () => {
    const p = { nodes: [] };
    expect(definePack(p)).toBe(p);
  });

  it('a disabled pack is never imported', async () => {
    const dir = makePack(tmp(), 'off', baseManifest('off'), 'throw new Error("must not be imported");');
    const r = await loadPacks([dir], new NodeRegistry(), { disabled: ['off'] });
    expect(r).toEqual({ loaded: [], failed: [], disabled: [expect.objectContaining({ id: 'off' })] });
  });

  it('an entry outside the pack folder is refused', async () => {
    const dir = makePack(tmp(), 'esc', { ...baseManifest('esc'), entry: '../outside.mjs' }, '');
    const r = await loadPacks([dir], new NodeRegistry());
    expect(r.failed[0].error).toBe('lfpack.json: entry: must be a path inside the pack folder');
  });

  it('a pack whose entry never settles times out', async () => {
    const dir = makePack(tmp(), 'hang', baseManifest('hang'), 'await new Promise(() => {}); export default { nodes: [] };');
    const r = await loadPacks([dir], new NodeRegistry(), { timeoutMs: 100 });
    expect(r.failed[0].error).toBe('Pack hang did not finish loading within 0.1 s.');
  });

  it('packs cannot add data types', async () => {
    const dir = makePack(tmp(), 'types', baseManifest('types'), 'export default { nodes: [], dataTypes: [{ k: "money" }] };');
    const r = await loadPacks([dir], new NodeRegistry());
    expect(r.failed[0].error).toBe('Pack types: packs cannot add data types in engine API 1.');
  });
});

group('registerBundledPack', () => {
  const manifest = { ...baseManifest('bundled'), entry: 'entry.ts', permissions: ['instruments'] };
  const nodes = [{ kind: 'read', title: 'Read', category: 'Instruments', aliases: [], glyph: 'R', inputs: [], outputs: [{ id: 'v', label: 'v', type: { k: 'f64' } }],
    effects: 'instrument', doc: 'Reads one value from a device.', evaluate: () => ({ v: 1 }) }];
  it('registers an already-imported pack with the same rules as loadPacks', () => {
    const reg = new NodeRegistry();
    expect(registerBundledPack(manifest, definePack({ nodes: nodes as never }), reg)).toEqual({ manifest, status: 'loaded' });
    expect(reg.packOf('bundled/read')).toBe('bundled');
    expect(registerBundledPack(manifest, { nodes }, new NodeRegistry(), { disabled: ['bundled'] }).status).toBe('disabled');
    expect(() => registerBundledPack({ ...manifest, permissions: [] }, { nodes }, new NodeRegistry()))
      .toThrow('Pack bundled: node bundled/read has effects "instrument", which needs the "instruments" permission in lfpack.json.');
  });
});

group('controls', () => {
  it('registers pack control kinds namespaced, with the component path inside the pack', async () => {
    const controls = new ControlRegistry();
    await loadPacks([ACME], new NodeRegistry(), { controls });
    const dial = controls.get('acme/dial')!;
    expect(dial).toMatchObject({ pack: 'acme', def: { kind: 'acme/dial', title: 'Dial', roles: ['control', 'indicator'] } });
    expect(dial.componentPath).toBe(join(ACME, 'ui/Dial.js'));
    expect(describeControls(controls)).toEqual([{ kind: 'acme/dial', title: 'Dial', group: 'Inputs', roles: ['control', 'indicator'], pack: 'acme',
      defaults: { role: 'control', showLabel: true, w: 96, h: 96, type: { k: 'f64' }, value: 0, props: { min: 0, max: 10 } },
      componentUrl: 'lfpack://acme/ui/Dial.js' }]);
  });

  it('a control whose component file is missing fails the pack', async () => {
    const dir = makePack(tmp(), 'ctl', baseManifest('ctl'), `export default { nodes: [], controls: [{ kind: 'k', title: 'K', group: 'Inputs',
      roles: ['control'], defaults: { role: 'control', showLabel: true, w: 40, h: 20, type: { k: 'f64' }, value: 0, props: {} }, component: 'ui/K.js' }] };`);
    const r = await loadPacks([dir], new NodeRegistry(), { controls: new ControlRegistry() });
    expect(r.failed[0].error).toBe('Pack ctl: control ctl/k: component file ui/K.js is missing.');
  });
});

group('catalog', () => {
  it('catalogPorts resolves dynamic ports for a config, as plain data', async () => {
    const reg = new NodeRegistry();
    await loadPacks([ACME], reg);
    const p = catalogPorts(reg, 'acme/sum', { count: 3 });
    expect(p).toEqual({ inputs: [0, 1, 2].map((n) => ({ id: `in${n}`, label: `value ${n + 1}`, type: { k: 'f64' } })),
      outputs: [{ id: 'sum', label: 'sum', type: { k: 'f64' } }] });
    expect(catalogPorts(reg, 'acme/sum', { count: 0 })).toEqual({ error: 'acme/sum: bad config: count: Too small: expected number to be >=1' });
    expect(catalogPorts(reg, 'nope', {})).toEqual({ error: 'Unknown node kind nope.' });
  });

  it('describe() works for every core node (schemas with transforms and refinements included)', () => {
    const reg = new NodeRegistry();
    registerCorePack(reg);
    const metas = describe(reg);
    expect(metas.every((m) => typeof m.configSchema === 'object')).toBe(true);
    expect(JSON.parse(JSON.stringify(metas.filter((m) => m.kind.startsWith('str.'))))).toBeTruthy();
  });
});

group('PackHost', () => {
  it('disable removes a pack\'s kinds and enable brings them back; core stays', async () => {
    const host = new PackHost();
    expect(host.registry.get('num.add')).toBeDefined();
    let r = await host.reload({ dirs: [ACME] });
    expect(r.loaded.map((m) => m.id)).toEqual(['acme']);
    expect(host.registry.get('acme/double')).toBeDefined();
    expect(host.controls.get('acme/dial')).toBeDefined();
    r = await host.reload({ dirs: [ACME], disabled: ['acme'] });
    expect(host.registry.get('acme/double')).toBeUndefined();
    expect(host.controls.get('acme/dial')).toBeUndefined();
    expect(host.registry.get('num.add')).toBeDefined();
    r = await host.reload({ dirs: [ACME] });
    expect(host.registry.get('acme/double')).toBeDefined();
    expect(host.packs().map((p) => [p.id, p.status])).toEqual([['core', 'loaded'], ['acme', 'loaded']]);
  });

  it('bundled packs are registered on every reload and can be disabled', async () => {
    const manifest = { ...baseManifest('bundled'), entry: 'entry.ts' };
    const host = new PackHost([{ manifest, definition: { nodes: [{ kind: 'one', title: 'One', category: 'Math', aliases: [], glyph: '1', inputs: [],
      outputs: [{ id: 'v', label: 'v', type: { k: 'f64' } }], effects: 'pure', doc: 'Always gives one.', evaluate: () => ({ v: 1 }) }] } }]);
    await host.reload({ dirs: [ACME] });
    expect(host.registry.get('bundled/one')).toBeDefined();
    await host.reload({ dirs: [ACME], disabled: ['bundled'] });
    expect(host.registry.get('bundled/one')).toBeUndefined();
    expect(host.packs().map((p) => [p.id, p.status])).toEqual([['core', 'loaded'], ['bundled', 'disabled'], ['acme', 'loaded']]);
  });

  it('packs() lists failed and disabled packs with their reason', async () => {
    const future = makePack(tmp(), 'future', { ...baseManifest('future'), engineApi: 2 }, '');
    const host = new PackHost();
    await host.reload({ dirs: [ACME, future], disabled: ['acme'] });
    expect(host.packs()).toEqual([
      expect.objectContaining({ id: 'core', status: 'loaded' }),
      expect.objectContaining({ id: 'acme', status: 'disabled', dir: ACME }),
      expect.objectContaining({ id: null, status: 'failed', dir: future, error: expect.stringContaining('engine API 2') }),
    ]);
    expect(hasFunction(host.packs())).toBe(false);
  });
});
