import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { InteropError, type Cursor } from './bytes';
import { EMPTY_HEAP_CODECS, type HeapCodecTable, type HeapRecord } from './format';
import { HEAP_ROOT, readHeap } from './heap';

// A synthetic tag stream, invented for these tests. It has nothing to do with any real file.
//   0x01 u16 class   open        0x02          close         0x05 u16 class  checked close
//   0x03 u16 class   leaf        0x04 u16 tag u16 len bytes  attribute       0x00  end
const S = {
  open: (id: number) => [1, id >> 8, id & 0xff],
  close: () => [2],
  closeOf: (id: number) => [5, id >> 8, id & 0xff],
  leaf: (id: number) => [3, id >> 8, id & 0xff],
  attr: (tag: number, value: number[]) => [4, tag >> 8, tag & 0xff, value.length >> 8, value.length & 0xff, ...value],
  end: () => [0],
};
const stream = (...parts: number[][]) => Uint8Array.from(parts.flat());
const text = (s: string) => [...new TextEncoder().encode(s)];
const u16 = (v: number) => [v >> 8, v & 0xff];

const framing = {
  next(c: Cursor): HeapRecord {
    const op = c.u8();
    switch (op) {
      case 0: return { op: 'end' };
      case 1: return { op: 'open', classId: c.u16() };
      case 2: return { op: 'close' };
      case 3: return { op: 'leaf', classId: c.u16() };
      case 4: { const tag = c.u16(); return { op: 'attr', tag, value: c.bytes(c.u16()) }; }
      case 5: return { op: 'close', classId: c.u16() };
      default: throw new InteropError(`synthetic op ${op}`);
    }
  },
};
const dec = new TextDecoder();
const SYNTH: HeapCodecTable = {
  id: 'synthetic-test',
  compression: 'none',
  framing,
  classes: {
    10: { name: 'box', attrs: { 1: { name: 'label', decode: (b) => dec.decode(b) } } },
    20: { name: 'item', attrs: { 2: { name: 'pos', decode: (b) => [(b[0] << 8) | b[1], (b[2] << 8) | b[3]] } } },
  },
  commonAttrs: { 9: { name: 'note', decode: (b) => dec.decode(b) } },
};

const SAMPLE = stream(
  S.open(10), S.attr(1, text('outer')),
  S.leaf(20),
  S.open(20), S.attr(2, [...u16(3), ...u16(40)]), S.attr(9, text('hi')), S.close(),
  S.open(10), S.attr(1, text('inner')), S.open(99), S.attr(7, [1, 2]), S.close(), S.closeOf(10),
  S.close(),
);

describe('readHeap', () => {
  it('refuses with a plain message while the shipped codec table is empty', () => {
    expect(EMPTY_HEAP_CODECS.framing).toBeNull();
    expect(Object.keys(EMPTY_HEAP_CODECS.classes)).toEqual([]);
    expect(() => readHeap(SAMPLE)).toThrow(InteropError);
    expect(() => readHeap(SAMPLE)).toThrow(/pending licensed fixtures/);
  });

  it('builds the object tree from the tag stream with nesting', () => {
    const root = readHeap(SAMPLE, { codecs: SYNTH });
    expect(root.classId).toBe(HEAP_ROOT);
    expect(root.children).toHaveLength(1);
    const outer = root.children[0];
    expect(outer).toMatchObject({ classId: 10, className: 'box', attrs: { label: 'outer' } });
    expect(outer.children.map((n) => n.classId)).toEqual([20, 20, 10]);
    expect(outer.children[0]).toEqual({ classId: 20, className: 'item', attrs: {}, children: [] });
    expect(outer.children[1].attrs).toEqual({ pos: [3, 40], note: 'hi' });
    const inner = outer.children[2];
    expect(inner.attrs).toEqual({ label: 'inner' });
    expect(inner.children[0]).toMatchObject({ classId: 99, className: undefined, attrs: { 'tag:7': Uint8Array.from([1, 2]) } });
  });

  it('reports unknown class ids as warnings and keeps them in the tree', () => {
    const warnings: string[] = [];
    readHeap(SAMPLE, { codecs: SYNTH, warnings });
    expect(warnings).toEqual(['Unknown heap class id 99 (seen 1 time).']);
  });

  it('collects a repeated attribute into a list', () => {
    const root = readHeap(stream(S.open(10), S.attr(1, text('a')), S.attr(1, text('b')), S.attr(1, text('c')), S.close()), { codecs: SYNTH });
    expect(root.children[0].attrs.label).toEqual(['a', 'b', 'c']);
  });

  it('stops at an explicit end record', () => {
    const root = readHeap(stream(S.leaf(20), S.end(), [0xee, 0xee]), { codecs: SYNTH });
    expect(root.children).toHaveLength(1);
  });

  it('inflates a zlib section', () => {
    const root = readHeap(deflateSync(SAMPLE), { codecs: { ...SYNTH, compression: 'zlib' } });
    expect(root.children[0].attrs.label).toBe('outer');
  });

  it('inflates a size-prefixed zlib section and checks the size', () => {
    const z = deflateSync(SAMPLE);
    const sized = (n: number) => Uint8Array.from([n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff, ...z]);
    const codecs = { ...SYNTH, compression: 'zlib-sized' as const };
    expect(readHeap(sized(SAMPLE.length), { codecs }).children[0].children).toHaveLength(3);
    expect(() => readHeap(sized(SAMPLE.length + 1), { codecs })).toThrow(/size/);
  });

  it('throws InteropError for a corrupt zlib stream', () => {
    expect(() => readHeap(Uint8Array.from([0x78, 0x9c, 1, 2, 3, 4]), { codecs: { ...SYNTH, compression: 'zlib' } })).toThrow(InteropError);
  });

  it('throws InteropError for unbalanced or mismatched nesting', () => {
    expect(() => readHeap(stream(S.close()), { codecs: SYNTH })).toThrow(/closes more objects/);
    expect(() => readHeap(stream(S.open(10), S.open(20)), { codecs: SYNTH })).toThrow(/ends inside 2 open objects/);
    expect(() => readHeap(stream(S.open(10), S.closeOf(20)), { codecs: SYNTH })).toThrow(/closes class 20 but class 10 is open/);
  });

  it('throws InteropError, never a crash, for every truncated prefix', () => {
    for (let n = 1; n < SAMPLE.length; n++) {
      let err: unknown;
      try {
        readHeap(SAMPLE.subarray(0, n), { codecs: SYNTH });
      } catch (e) {
        err = e;
      }
      expect(err, `prefix ${n}`).toBeInstanceOf(InteropError);
    }
  });

  it('enforces depth and size limits', () => {
    const deep = stream(...Array.from({ length: 40 }, () => S.open(10)), ...Array.from({ length: 40 }, () => S.close()));
    expect(() => readHeap(deep, { codecs: SYNTH, maxDepth: 32 })).toThrow(/deeper than 32/);
    expect(readHeap(deep, { codecs: SYNTH, maxDepth: 64 }).children).toHaveLength(1);
    const many = stream(...Array.from({ length: 20 }, () => S.leaf(20)));
    expect(() => readHeap(many, { codecs: SYNTH, maxNodes: 10 })).toThrow(/more than 10 objects/);
  });

  it('refuses a framing that does not advance', () => {
    const stuck: HeapCodecTable = { ...SYNTH, framing: { next: () => ({ op: 'leaf', classId: 1 }) } };
    expect(() => readHeap(stream(S.leaf(1)), { codecs: stuck })).toThrow(/did not advance/);
  });

  it('wraps a failing attribute decoder in an InteropError that names the class and tag', () => {
    const bad: HeapCodecTable = { ...SYNTH, classes: { 10: { name: 'box', attrs: { 1: { name: 'label', decode: () => { throw new Error('boom'); } } } } } };
    expect(() => readHeap(stream(S.open(10), S.attr(1, [1]), S.close()), { codecs: bad })).toThrow(/class 10 \(box\), tag 1: boom/);
  });
});
