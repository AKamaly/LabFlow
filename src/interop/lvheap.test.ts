// Real-file reader tests. The byte-level cases are built here by our own writer; the public-set cases read
// public-vis/ (outside the repo) and are skipped when it is absent.
//
// LabVIEW is a trademark of National Instruments.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodeViFile } from './decoded';
import { loadFunctionMap } from './function-map';
import { cls, kid, parseLvHeap, readLvHeap, uid } from './lvheap';
import { linkCallSlots } from './lvlink';
import { LV_PROFILE } from './lvprofile';
import { failureBucket } from './public-eval';

/** One record: size code, attrs, scope, tag, content. */
function rec(tag: number, scope: 0 | 1 | 2, opts: { attrs?: [number, number][]; content?: number[]; flag?: boolean } = {}): number[] {
  const c = opts.content;
  let size = 0;
  if (opts.flag) size = 7;
  else if (c && c.length >= 1 && c.length <= 5) size = c.length;
  else if (c) size = 6;
  const cmd = (size << 13) | ((opts.attrs ? 1 : 0) << 12) | (scope << 10) | tag;
  const out = [cmd >> 8, cmd & 255];
  if (opts.attrs) {
    out.push(opts.attrs.length);
    for (const [t, v] of opts.attrs) out.push(t & 255, (v >> 8) & 255, v & 255);
  }
  if (c && size === 6) out.push(c.length);
  if (c) out.push(...c);
  return out;
}

function stream(records: number[][]): Uint8Array {
  const body = records.flat();
  const n = body.length;
  return new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255, ...body]);
}

describe('real-file heap reader', () => {
  it('reads open, leaf and close records with attributes and content', () => {
    const s = stream([rec(0x18, 0, { attrs: [[-2, 47], [-3, 9]] }), rec(0xea, 1, { content: [0x04, 0x1c] }),
      rec(0x22, 1, { content: [...'hello world'].map((ch) => ch.charCodeAt(0)) }), rec(0xe4, 1, { flag: true }), rec(0x18, 2)]);
    const root = parseLvHeap(s);
    const o = root.kids[0];
    expect(cls(o)).toBe(47);
    expect(uid(o)).toBe(9);
    expect(Array.from(kid(o, 0xea)!.content!)).toEqual([0x04, 0x1c]);
    expect(new TextDecoder().decode(kid(o, 0x22)!.content)).toBe('hello world');
    expect(kid(o, 0xe4)!.flag).toBe(true);
  });

  it('refuses a stream whose closes do not match', () => {
    expect(() => parseLvHeap(stream([rec(0x18, 0), rec(0x19, 2)]))).toThrow(/closes tag/);
    expect(() => parseLvHeap(stream([rec(0x18, 0)]))).toThrow(/ends inside/);
  });

  it('inflates a section: u32 inflated size, then zlib', () => {
    const raw = stream([rec(0x18, 1, { attrs: [[-2, 3]] })]);
    const z = deflateSync(raw);
    const sec = new Uint8Array(4 + z.length);
    new DataView(sec.buffer).setUint32(0, raw.length);
    sec.set(z, 4);
    expect(cls(readLvHeap(sec).kids[0])).toBe(3);
  });

  it('groups failure messages without numbers or names', () => {
    expect(failureBucket('compile: "Foo" input 3 needs a wire')).toBe('compile: "…" input N needs a wire');
  });

  it('links subVI slots to connector ordinals', () => {
    const callee = { name: 'Callee.vi', panel: { objects: [] }, diagram: { nodes: [], wires: [] },
      connector: [{ object: 'a', dir: 'in' as const, index: 11 }, { object: 'b', dir: 'in' as const, index: 8 }, { object: 'c', dir: 'out' as const, index: 3 }] };
    const caller = { name: 'Caller.vi', panel: { objects: [] }, connector: [],
      diagram: { nodes: [{ kind: 'subvi' as const, id: 'n1', name: 'Callee.vi', terms: [{ dir: 'in' as const, index: 11, slot: 11 }, { dir: 'out' as const, index: 3, slot: 3 }] }],
        wires: [{ from: { node: 'k', port: 'value' }, to: { node: 'n1', port: 'in:11' } }] } };
    expect(linkCallSlots([caller, callee])).toEqual({ linked: 1, open: 0 });
    expect(caller.diagram.wires[0].to.port).toBe('in:1');
  });
});

const PUBLIC = process.env['LABFLOW_PUBLIC_VIS'] ?? resolve(process.cwd(), '../public-vis');
const parrot = join(PUBLIC, 'emilybache__Parrot-Refactoring-Kata/LabVIEW/Parrot/Compute Base Speed for Voltage.vi');

describe.skipIf(!existsSync(parrot))('real files from the public set (public-vis/)', () => {
  it('decodes a LabVIEW 20 VI: panel roles, connector, constant, Multiply and the subVI call', () => {
    const vi = decodeViFile(new Uint8Array(readFileSync(parrot)), { profile: LV_PROFILE });
    expect(vi.name).toBe('Compute Base Speed for Voltage.vi');
    const byLabel = new Map(vi.panel.objects.map((o) => [o.label, o]));
    expect(byLabel.get('Adjusted Base Speed')?.role).toBe('indicator');
    expect(byLabel.get('Adjusted Base Speed')?.type).toEqual({ k: 'f64' });
    expect(byLabel.get('error in')?.role).toBe('control');
    expect(vi.connector.length).toBe(5);
    const consts = vi.diagram.nodes.filter((n) => n.kind === 'constant');
    expect(consts.map((c) => (c as { value: unknown }).value)).toContain(24);
    const fns = vi.diagram.nodes.filter((n) => n.kind === 'function').map((n) => (n as { name: string }).name);
    expect(fns).toContain('Multiply');
    expect(vi.diagram.nodes.some((n) => n.kind === 'subvi' && n.name === 'Compute Base Speed.vi')).toBe(true);
    expect(loadFunctionMap().lookup({ primId: 1052, name: '' })?.target.kind).toBe('num.mul');
  });
});

const lrc = join(PUBLIC, 'rfporter__Modbus-Master/MB_ADU_ASCII/Calc LRC-8.vi');
describe.skipIf(!existsSync(lrc))('importing a real VI through the app importer', () => {
  it('writes a translated program, not a bridge-only stub', async () => {
    const { mkdtempSync, readdirSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { importLabviewProject } = await import('../main/import-labview');
    const out = mkdtempSync(join(tmpdir(), 'lf-real-'));
    try {
      const r = await importLabviewProject(lrc, out);
      const lfp = r.programs.find((p) => p.endsWith('.lfp'))!;
      const doc = JSON.parse(readFileSync(join(r.outDir, lfp), 'utf8'));
      expect(doc.description).not.toMatch(/bridge/i);
      expect(JSON.stringify(doc.diagram)).toContain('loop.for');
      expect(readdirSync(out).length).toBeGreaterThan(0);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
