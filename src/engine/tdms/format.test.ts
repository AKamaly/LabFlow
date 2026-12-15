// TDMS format: byte sequences built by hand from the public format description, then read with TdmsModel; and the
// writer's segments read back.
import { describe, expect, it } from 'vitest';
import { TDS, TdmsFormatError, TdmsModel, encodeSegment, objectPath, splitPath, timeFromParts, timeToParts } from './format';

// Little helpers that only lay bytes down; they do not use the writer under test.
const u32 = (v: number, be = false) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, !be); return [...b]; };
const i32 = (v: number, be = false) => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v, !be); return [...b]; };
const i16 = (v: number, be = false) => { const b = new Uint8Array(2); new DataView(b.buffer).setInt16(0, v, !be); return [...b]; };
const u64 = (v: number | bigint, be = false) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), !be); return [...b]; };
const f64 = (v: number, be = false) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, !be); return [...b]; };
const str = (s: string, be = false) => { const b = [...new TextEncoder().encode(s)]; return [...u32(b.length, be), ...b]; };
const TAG = [0x54, 0x44, 0x53, 0x6d];   // "TDSm"

function segment(toc: number, meta: number[], raw: number[], be = false): number[] {
  return [...TAG, ...u32(toc), ...u32(4713, be), ...u64(meta.length + raw.length, be), ...u64(meta.length, be), ...meta, ...raw];
}

describe('TDMS reader on hand-built bytes', () => {
  it('reads a minimal segment: root, group and an i32 channel with properties', () => {
    // Segment with kTocMetaData (0x2), kTocNewObjList (0x4) and kTocRawData (0x8).
    const meta = [
      ...u32(3),                                     // three objects
      ...str('/'), ...u32(0xffffffff),               // the file: no raw data
      ...u32(1), ...str('title'), ...u32(0x20), ...str('demo'),
      ...str("/'G'"), ...u32(0xffffffff), ...u32(0), // the group: no raw data, no properties
      ...str("/'G'/'V'"),
      ...u32(20), ...u32(3), ...u32(1), ...u64(3),   // index length 20, tdsTypeI32, dimension 1, 3 values
      ...u32(1), ...str('unit_string'), ...u32(0x20), ...str('V'),
    ];
    const raw = [...i32(1), ...i32(-2), ...i32(300)];
    const bytes = new Uint8Array(segment(0x0e, meta, raw));
    expect(bytes.length).toBe(28 + meta.length + raw.length);
    const m = new TdmsModel();
    m.addSegments(bytes);
    expect([...m.objects.keys()]).toEqual(['/', "/'G'", "/'G'/'V'"]);
    expect(m.objects.get('/')!.properties.get('title')).toEqual({ code: 0x20, value: 'demo' });
    const v = m.objects.get("/'G'/'V'")!;
    expect(v.group).toBe('G');
    expect(v.channel).toBe('V');
    expect(v.code).toBe(TDS.i32);
    expect(v.properties.get('unit_string')!.value).toBe('V');
    expect(m.read("/'G'/'V'")).toEqual([1, -2, 300]);
    expect(m.read("/'G'/'V'", 1, 1)).toEqual([-2]);
    expect(m.truncated).toBe(false);
  });

  it('follows incremental metadata: a raw-only segment, index reuse (0) and a new string channel', () => {
    const meta1 = [...u32(1), ...str("/'G'/'V'"), ...u32(20), ...u32(3), ...u32(1), ...u64(2), ...u32(0)];
    const s1 = segment(0x0e, meta1, [...i32(10), ...i32(11)]);
    // No metadata: the same object list and raw data index as before.
    const s2 = segment(0x08, [], [...i32(12), ...i32(13)]);
    // Metadata without a new object list: V reuses its index (raw data index 0), S is added with two strings.
    const meta3 = [
      ...u32(2),
      ...str("/'G'/'V'"), ...u32(0), ...u32(0),
      ...str("/'G'/'S'"), ...u32(28), ...u32(0x20), ...u32(1), ...u64(2), ...u64(4 * 2 + 3), ...u32(0),
    ];
    const raw3 = [...i32(14), ...i32(15), ...u32(1), ...u32(3), ...[0x61, 0x62, 0x63]];   // "a", "bc"
    const s3 = segment(0x0a, meta3, raw3);
    const m = new TdmsModel();
    m.addSegments(new Uint8Array([...s1, ...s2, ...s3]));
    expect(m.read("/'G'/'V'")).toEqual([10, 11, 12, 13, 14, 15]);
    expect(m.read("/'G'/'S'")).toEqual(['a', 'bc']);
    expect(m.read("/'G'/'V'", 3, 2)).toEqual([13, 14]);
  });

  it('reads several chunks of interleaved data', () => {
    const meta = [
      ...u32(2),
      ...str("/'G'/'A'"), ...u32(20), ...u32(2), ...u32(1), ...u64(2), ...u32(0),   // i16, 2 values per chunk
      ...str("/'G'/'B'"), ...u32(20), ...u32(2), ...u32(1), ...u64(2), ...u32(0),
    ];
    // Two chunks, each row A then B.
    const raw = [...i16(1), ...i16(-1), ...i16(2), ...i16(-2), ...i16(3), ...i16(-3), ...i16(4), ...i16(-4)];
    const m = new TdmsModel();
    m.addSegments(new Uint8Array(segment(0x2e, meta, raw)));
    expect(m.read("/'G'/'A'")).toEqual([1, 2, 3, 4]);
    expect(m.read("/'G'/'B'")).toEqual([-1, -2, -3, -4]);
  });

  it('reads a big-endian segment', () => {
    const be = true;
    const meta = [...u32(1, be), ...str("/'G'/'X'", be), ...u32(20, be), ...u32(10, be), ...u32(1, be), ...u64(2, be), ...u32(1, be),
      ...str('gain', be), ...u32(10, be), ...f64(2.5, be)];
    const raw = [...f64(1.25, be), ...f64(-7, be)];
    const m = new TdmsModel();
    m.addSegments(new Uint8Array(segment(0x4e, meta, raw, be)));
    expect(m.read("/'G'/'X'")).toEqual([1.25, -7]);
    expect(m.objects.get("/'G'/'X'")!.properties.get('gain')!.value).toBe(2.5);
  });

  it('decodes a time stamp: fractions of 2^-64 s, then seconds since 1904', () => {
    const t = [...u64(2n ** 63n), ...u64(2082844800 + 1)];   // 1970-01-01 00:00:01.5 UTC
    const meta = [...u32(1), ...str('/'), ...u32(0xffffffff), ...u32(1), ...str('start'), ...u32(0x44), ...t];
    const m = new TdmsModel();
    m.addSegments(new Uint8Array(segment(0x02, meta, [])));
    expect(m.objects.get('/')!.properties.get('start')!.value).toBe(1500);
    expect(timeFromParts(BigInt(2082844800), 0n)).toBe(0);
    const p = timeToParts(Date.UTC(2026, 0, 2, 3, 4, 5, 250));
    expect(timeFromParts(p.seconds, p.fraction)).toBeCloseTo(Date.UTC(2026, 0, 2, 3, 4, 5, 250), 6);
  });

  it('keeps the whole values of a segment that was cut short', () => {
    const meta = [...u32(1), ...str("/'G'/'V'"), ...u32(20), ...u32(3), ...u32(1), ...u64(4), ...u32(0)];
    const full = segment(0x0e, meta, [...i32(1), ...i32(2), ...i32(3), ...i32(4)]);
    const m = new TdmsModel();
    m.addSegments(new Uint8Array(full.slice(0, full.length - 6)));   // the last value and a half are missing
    expect(m.truncated).toBe(true);
    expect(m.read("/'G'/'V'")).toEqual([1, 2]);
  });

  it('refuses a file that is not TDMS, with the byte position', () => {
    const m = new TdmsModel();
    expect(() => m.addSegments(new TextEncoder().encode('hello, this is not a TDMS file at all'))).toThrow(TdmsFormatError);
    expect(() => m.addSegments(new TextEncoder().encode('hello, this is not a TDMS file at all'))).toThrow(/byte 0/);
  });
});

describe('TDMS writer', () => {
  it('writes segments the reader reads back, for every type', () => {
    const t0 = Date.UTC(2026, 11, 14, 10, 0, 0, 125);
    const seg = encodeSegment([
      { path: '/', properties: [['name', { code: TDS.string, value: 'f' }]] },
      { path: objectPath('G') },
      { path: objectPath('G', 'f64'), data: { code: TDS.f64, values: [1.5, -2.25] } },
      { path: objectPath('G', 'f32'), data: { code: TDS.f32, values: [0.5] } },
      { path: objectPath('G', 'i8'), data: { code: TDS.i8, values: [-128, 127] } },
      { path: objectPath('G', 'i16'), data: { code: TDS.i16, values: [-32768] } },
      { path: objectPath('G', 'i32'), data: { code: TDS.i32, values: [-5] } },
      { path: objectPath('G', 'i64'), data: { code: TDS.i64, values: [-(2n ** 63n), 2n ** 62n] } },
      { path: objectPath('G', 'u8'), data: { code: TDS.u8, values: [255] } },
      { path: objectPath('G', 'u16'), data: { code: TDS.u16, values: [65535] } },
      { path: objectPath('G', 'u32'), data: { code: TDS.u32, values: [4294967295] } },
      { path: objectPath('G', 'u64'), data: { code: TDS.u64, values: [2n ** 64n - 1n] } },
      { path: objectPath('G', 'str'), data: { code: TDS.string, values: ['', 'héllo', "it's"] } },
      { path: objectPath('G', 'bool'), data: { code: TDS.bool, values: [true, false] } },
      { path: objectPath('G', 'time'), data: { code: TDS.time, values: [t0] } },
    ]);
    const m = new TdmsModel();
    m.addSegments(seg);
    const r = (c: string) => m.read(objectPath('G', c));
    expect(r('f64')).toEqual([1.5, -2.25]);
    expect(r('f32')).toEqual([0.5]);
    expect(r('i8')).toEqual([-128, 127]);
    expect(r('i16')).toEqual([-32768]);
    expect(r('i32')).toEqual([-5]);
    expect(r('i64')).toEqual([-(2n ** 63n), 2n ** 62n]);
    expect(r('u8')).toEqual([255]);
    expect(r('u16')).toEqual([65535]);
    expect(r('u32')).toEqual([4294967295]);
    expect(r('u64')).toEqual([2n ** 64n - 1n]);
    expect(r('str')).toEqual(['', 'héllo', "it's"]);
    expect(r('bool')).toEqual([true, false]);
    expect(r('time')[0]).toBeCloseTo(t0, 6);
    // The lead-in: tag, mask, version and lengths as the format describes.
    const view = new DataView(seg.buffer, seg.byteOffset);
    expect(String.fromCharCode(...seg.subarray(0, 4))).toBe('TDSm');
    expect(view.getUint32(4, true)).toBe(0x0e);
    expect(view.getUint32(8, true)).toBe(4713);
    expect(Number(view.getBigUint64(12, true))).toBe(seg.length - 28);
  });

  it('a metadata-only segment has no raw data flag', () => {
    const seg = encodeSegment([{ path: '/', properties: [['a', { code: TDS.f64, value: 1 }]] }]);
    expect(new DataView(seg.buffer).getUint32(4, true)).toBe(0x06);
    const m = new TdmsModel();
    m.addSegments(seg);
    expect(m.objects.get('/')!.properties.get('a')!.value).toBe(1);
  });

  it('quotes names: a quote in a name is doubled', () => {
    expect(objectPath("it's", 'a/b')).toBe("/'it''s'/'a/b'");
    expect(splitPath("/'it''s'/'a/b'")).toEqual(["it's", 'a/b']);
    expect(splitPath('/')).toEqual([]);
  });
});
