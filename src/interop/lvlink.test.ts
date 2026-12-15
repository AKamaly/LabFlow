// Link paths from a diagram's link section (LIbd), on synthetic files written by our own writer.
//
// LabVIEW is a trademark of National Instruments.
import { describe, expect, it } from 'vitest';
import { lvFile } from '../../test/fixtures/interop/make-lvvi';
import type { DecodedVi } from './decoded';
import { linkCallSlots, linkPaths, linkTarget, resolveLinkPath } from './lvlink';
import { readRsrc } from './rsrc';

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const pascal = (s: string) => [s.length, ...ascii(s)];
const u16 = (n: number) => [(n >> 8) & 255, n & 255];
const u32 = (n: number) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];

/** One link record: a type code, the name, then a PTH0 path of `kind` with `comps`. */
function link(name: string, kind: number, comps: string[]): number[] {
  const body = [...u16(kind), ...u16(comps.length), ...comps.flatMap(pascal)];
  return [...ascii('IUVI'), ...u32(0), ...pascal(name), 0, ...ascii('PTH0'), ...u32(body.length), ...body, ...u32(2), 0, 0];
}

describe('link paths', () => {
  it('reads relative and symbolic-root paths by file name; other absolute paths and doubled names are left out', () => {
    const libd = Uint8Array.from([0, 1, ...ascii('BDHP'),
      ...link('Error Query.vi', 1, ['', 'Utility', 'Error Query.vi']),
      ...link('Close.vi', 0, ['<instrlib>', 'Meter', 'Public', 'Close.vi']),
      ...link('Error Cluster From Error Code.vi', 0, ['C:', 'somewhere', 'Error Cluster From Error Code.vi']),
      ...link('Twice.vi', 1, ['', 'a', 'Twice.vi']), ...link('Twice.vi', 1, ['', 'b', 'Twice.vi']),
      ...ascii('PTH0'), ...u32(0)]);
    const f = readRsrc(lvFile({ LIbd: libd }));
    expect([...linkPaths(f)]).toEqual([
      ['error query.vi', ['', 'Utility', 'Error Query.vi']],
      ['close.vi', ['<instrlib>', 'Meter', 'Public', 'Close.vi']],
    ]);
  });

  it('resolves a relative path from the calling file; a symbolic root matches one file by its tail', () => {
    expect(resolveLinkPath('Lib/Public/Init.vi', ['', 'Utility', 'Q.vi'])).toBe('Lib/Public/Utility/Q.vi');
    expect(resolveLinkPath('Lib/Public/Init.vi', ['', '', 'Private', 'S.vi'])).toBe('Lib/Private/S.vi');
    const files = ['A/Meter/Public/Close.vi', 'B/Other/Public/Close.vi', 'Lib/Public/Utility/Q.vi'];
    expect(linkTarget('Lib/Public/Init.vi', ['', 'utility', 'q.vi'], files)).toBe('Lib/Public/Utility/Q.vi');
    expect(linkTarget('X.vi', ['<instrlib>', 'Meter', 'Public', 'Close.vi'], files)).toBe('A/Meter/Public/Close.vi');
    expect(linkTarget('X.vi', ['<instrlib>', 'Public', 'Close.vi'], files)).toBeUndefined();
    expect(linkTarget('X.vi', ['', 'Nope.vi'], files)).toBeUndefined();
  });

  it('links a call by its path before its name when two VIs share a name', () => {
    const vi = (name: string, outs: number): DecodedVi => ({ name, panel: { objects: [] }, diagram: { nodes: [], wires: [] },
      connector: Array.from({ length: outs }, (_, k) => ({ object: `fp${k}`, dir: 'out' as const, index: k + 4 })) });
    const a = vi('Q.vi', 1);
    const b = vi('Q.vi', 2);
    const caller: DecodedVi = { name: 'C.vi', panel: { objects: [] }, connector: [], diagram: { wires: [], nodes: [
      { kind: 'subvi', id: 'n1', name: 'Q.vi', linkPath: ['', 'b', 'Q.vi'], terms: [{ dir: 'in', index: 5, slot: 5 }] }] } };
    linkCallSlots([caller, a, b], [], (_c, call) => (call.linkPath?.[1] === 'b' ? b : undefined));
    const n = caller.diagram.nodes[0];
    expect(n.kind === 'subvi' && n.terms[0]).toMatchObject({ dir: 'out', index: 1 });
  });
});
