import { describe, expect, it } from 'vitest';
import { makeRsrc, rsrcLayout, strList, type RsrcSpec } from '../../test/fixtures/interop/make-rsrc';
import { InteropError, MAX_SECTIONS, findBlock, listBaseNameResolver, readRsrc, readStrList, sectionOf } from './rsrc';

const bytes = (...xs: number[]) => Uint8Array.from(xs);

const SPEC: RsrcSpec = {
  fileType: 'TST1',
  creator: 'LFTS',
  version: 3,
  blocks: [
    { type: 'AAAA', sections: [{ id: 0, data: bytes(1, 2, 3) }] },
    { type: 'BBBB', sections: [{ id: 0, name: 'first', data: bytes() }, { id: -7, name: 'Café', data: bytes(0xff, 0, 0xfe) }] },
    { type: 'STR#', sections: [{ id: 5, data: strList(['alpha', 'Ünïcode é', '']) }] },
  ],
};

describe('readRsrc', () => {
  it('round-trips header fields, blocks, section ids and data', () => {
    const f = readRsrc(makeRsrc(SPEC));
    expect(f.fileType).toBe('TST1');
    expect(f.creator).toBe('LFTS');
    expect(f.version).toBe(3);
    expect(f.blocks.map((b) => b.type)).toEqual(['AAAA', 'BBBB', 'STR#']);
    expect(f.blocks[0].sections).toEqual([{ id: 0, data: bytes(1, 2, 3) }]);
    expect(f.blocks[1].sections.map((s) => s.id)).toEqual([0, -7]);
    expect([...f.blocks[1].sections[1].data]).toEqual([0xff, 0, 0xfe]);
    expect(f.blocks[1].sections[0].data.length).toBe(0);
  });

  it('leaves names unresolved by default, since the name table base is not recorded yet', () => {
    const f = readRsrc(makeRsrc(SPEC));
    expect(f.blocks[1].sections.every((s) => s.name === undefined)).toBe(true);
  });

  it('resolves names through a name resolver hook', () => {
    const f = readRsrc(makeRsrc(SPEC), { resolveName: listBaseNameResolver });
    expect(f.blocks[1].sections.map((s) => s.name)).toEqual(['first', 'Café']);
    expect(f.blocks[0].sections[0].name).toBeUndefined();
  });

  it('decodes STR#-style text as Mac OS Roman Pascal strings', () => {
    const f = readRsrc(makeRsrc(SPEC));
    expect(readStrList(sectionOf(f, 'STR#', 5)!.data)).toEqual(['alpha', 'Ünïcode é', '']);
  });

  it('finds blocks and sections by type and id', () => {
    const f = readRsrc(makeRsrc(SPEC));
    expect(findBlock(f, 'BBBB')?.sections).toHaveLength(2);
    expect(findBlock(f, 'ZZZZ')).toBeUndefined();
    expect(sectionOf(f, 'BBBB', -7)?.data.length).toBe(3);
    expect(sectionOf(f, 'BBBB')?.id).toBe(0);
    expect(sectionOf(f, 'BBBB', 99)).toBeUndefined();
  });

  it('reads a view into a larger buffer (non-zero byteOffset)', () => {
    const raw = makeRsrc(SPEC);
    const big = new Uint8Array(raw.length + 10);
    big.set(raw, 7);
    expect(readRsrc(big.subarray(7, 7 + raw.length)).blocks).toHaveLength(3);
  });

  it('refuses a file without the RSRC magic', () => {
    const raw = makeRsrc(SPEC);
    raw[0] = 0x58;
    expect(() => readRsrc(raw)).toThrow(new InteropError('Not a LabVIEW resource file'));
    expect(() => readRsrc(new TextEncoder().encode('hello world, not a resource file at all'))).toThrow('Not a LabVIEW resource file');
  });

  it('throws InteropError, never a crash, for every truncated prefix', () => {
    const raw = makeRsrc(SPEC);
    for (let n = 0; n < raw.length; n++) {
      let err: unknown;
      try {
        readRsrc(raw.subarray(0, n));
      } catch (e) {
        err = e;
      }
      expect(err, `prefix ${n}`).toBeInstanceOf(InteropError);
    }
  });

  it('refuses a file whose info area does not start with a copy of the header', () => {
    const raw = makeRsrc(SPEC);
    raw[rsrcLayout(raw).infoOffset + 9] ^= 0xff;
    expect(() => readRsrc(raw)).toThrow(/header copy/);
  });

  it('refuses out-of-range block counts, table offsets and section data offsets', () => {
    const fresh = () => makeRsrc(SPEC);
    const patch = (raw: Uint8Array, at: number, v: number) => new DataView(raw.buffer).setUint32(at, v);

    const a = fresh();
    patch(a, rsrcLayout(a).listBase, 0xffffffff);
    expect(() => readRsrc(a)).toThrow(InteropError);

    const b = fresh();
    patch(b, rsrcLayout(b).listBase + 4 + 8, 0x7fffffff);
    expect(() => readRsrc(b)).toThrow(InteropError);

    const c = fresh();
    patch(c, rsrcLayout(c).listBase + 4 + 4, 0xfffffff0);
    expect(() => readRsrc(c)).toThrow(InteropError);

    const d = fresh();
    const tableRel = new DataView(d.buffer).getUint32(rsrcLayout(d).listBase + 4 + 8);
    patch(d, rsrcLayout(d).listBase + tableRel + 12, 0x7ffffff0);
    expect(() => readRsrc(d)).toThrow(InteropError);

    const e = fresh();
    patch(e, rsrcLayout(e).dataOffset, 0x00ffffff); // first section claims 16 MB
    expect(() => readRsrc(e)).toThrow(InteropError);
  });

  it('refuses a header whose areas lie past the end of the file', () => {
    const raw = makeRsrc(SPEC);
    new DataView(raw.buffer).setUint32(28, raw.length * 2); // data size
    expect(() => readRsrc(raw)).toThrow(/truncated or damaged/);
  });

  it('readStrList throws InteropError on a short list', () => {
    expect(() => readStrList(bytes(0, 0, 0, 2, 3, 0x41))).toThrow(InteropError);
  });

  // Final review I6: sections that all name the same bytes must not each copy them.
  it('returns sections as views and refuses sections that name far more bytes than the file holds', () => {
    const big = new Uint8Array(1024 * 1024);
    const spec: RsrcSpec = { fileType: 'TEST', creator: 'TEST', blocks: [{ type: 'DATA', sections: [{ id: 0, data: big },
      ...Array.from({ length: 99 }, (_, i) => ({ id: i + 1, data: new Uint8Array([1]) }))] }] };
    const bytes = makeRsrc(spec);
    const ok = readRsrc(bytes);
    expect(ok.blocks[0].sections[0].data.buffer).toBe(bytes.buffer);
    // Point every section at the first one's data: 100 x 1 MiB named by a 1 MiB file.
    const { listBase } = rsrcLayout(bytes);
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const table = listBase + v.getUint32(listBase + 4 + 8);
    const first = v.getUint32(table + 12);
    for (let s = 1; s < 100; s++) v.setUint32(table + 20 * s + 12, first);
    expect(() => readRsrc(bytes)).toThrow('name more bytes than the file holds');
  });

  it('caps the number of sections', () => {
    expect(MAX_SECTIONS).toBeLessThanOrEqual(100_000);
    const bytes = makeRsrc({ fileType: 'TEST', creator: 'TEST', blocks: [{ type: 'DATA', sections: [{ id: 0, data: new Uint8Array([1]) }] }] });
    const { listBase } = rsrcLayout(bytes);
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    v.setUint32(listBase + 4 + 4, MAX_SECTIONS); // section count is stored minus one
    expect(() => readRsrc(bytes)).toThrow(InteropError);
    expect(() => readRsrc(bytes)).toThrow(`more than ${MAX_SECTIONS} sections`);
  });
});
