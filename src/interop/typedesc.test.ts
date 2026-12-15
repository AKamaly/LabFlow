import { describe, expect, it } from 'vitest';
import { makeRsrc } from '../../test/fixtures/interop/make-rsrc';
import { Cursor } from './bytes';
import { EMPTY_PROFILE, type InteropProfile, type TypeDescFormat } from './format';
import { readRsrc } from './rsrc';
import { readTypeDescriptors } from './typedesc';

// A synthetic descriptor list, invented for these tests: u32 count, then per descriptor u8 code, u16 length, payload.
// Codes: 1 f64, 2 i32, 3 u32, 4 bool, 5 text, 6 path, 7 list (u16 element index), 8 record (u16 n, then u16 index +
// Pascal name per field), 9 enum (u16 n, Pascal items), 10 waveform, 11 error, 12 time.
const enc = new TextEncoder();
const pstr = (s: string) => [s.length, ...enc.encode(s)];
const u16 = (v: number) => [v >> 8, v & 0xff];
const td = (code: number, payload: number[] = []) => [code, ...u16(payload.length), ...payload];
const list = (...tds: number[][]) => Uint8Array.from([0, 0, 0, tds.length, ...tds.flat()]);

const pascal = (c: Cursor) => new TextDecoder().decode(c.bytes(c.u8()));
const FORMAT: TypeDescFormat = {
  block: 'TDSC',
  split(data) {
    const c = new Cursor(data, 'type descriptors');
    const n = c.u32();
    return Array.from({ length: n }, () => {
      const code = c.u8();
      return { code, payload: c.bytes(c.u16()) };
    });
  },
  codes: {
    1: { name: 'f64', decode: () => ({ k: 'f64' }) },
    2: { name: 'i32', decode: () => ({ k: 'i32' }) },
    3: { name: 'u32', decode: () => ({ k: 'u32' }) },
    4: { name: 'bool', decode: () => ({ k: 'bool' }) },
    5: { name: 'text', decode: () => ({ k: 'string' }) },
    6: { name: 'path', decode: () => ({ k: 'path' }) },
    7: { name: 'list', decode: (p, ctx) => ({ k: 'array', of: ctx.ref(ctx.cursor(p).u16()) }) },
    8: {
      name: 'record',
      decode: (p, ctx) => {
        const c = ctx.cursor(p);
        const n = c.u16();
        const fields = Array.from({ length: n }, () => {
          const type = ctx.ref(c.u16());
          return { name: pascal(c), type };
        });
        return { k: 'record', fields };
      },
    },
    9: {
      name: 'enum',
      decode: (p, ctx) => {
        const c = ctx.cursor(p);
        return { k: 'enum', items: Array.from({ length: c.u16() }, () => pascal(c)) };
      },
    },
    10: { name: 'waveform', decode: () => ({ k: 'waveform' }) },
    11: { name: 'error', decode: () => ({ k: 'error' }) },
    12: { name: 'time', decode: () => ({ k: 'time' }) },
  },
};
const PROFILE: InteropProfile = { ...EMPTY_PROFILE, id: 'synthetic-test', typeDescriptors: FORMAT };
const fileWith = (data: Uint8Array) => readRsrc(makeRsrc({ fileType: 'SYN1', creator: 'LFTS', blocks: [{ type: 'TDSC', sections: [{ id: 0, data }] }] }));

describe('readTypeDescriptors', () => {
  it('decodes numeric, bool, string, path, array, record, enum, waveform, error and time', () => {
    const f = fileWith(list(
      td(1), td(2), td(3), td(4), td(5), td(6),
      td(7, u16(0)),                                         // 6: list of f64
      td(8, [...u16(2), ...u16(3), ...pstr('ok'), ...u16(6), ...pstr('ys')]), // 7: record
      td(9, [...u16(2), ...pstr('Off'), ...pstr('On')]),     // 8: enum
      td(10), td(11), td(12),
      td(7, u16(6)),                                         // 12: list of list of f64
    ));
    const warnings: string[] = [];
    const types = readTypeDescriptors(f, { profile: PROFILE, warnings });
    expect(warnings).toEqual([]);
    expect(types).toEqual([
      { k: 'f64' }, { k: 'i32' }, { k: 'u32' }, { k: 'bool' }, { k: 'string' }, { k: 'path' },
      { k: 'array', of: { k: 'f64' } },
      { k: 'record', fields: [{ name: 'ok', type: { k: 'bool' } }, { name: 'ys', type: { k: 'array', of: { k: 'f64' } } }] },
      { k: 'enum', items: ['Off', 'On'] },
      { k: 'waveform' }, { k: 'error' }, { k: 'time' },
      { k: 'array', of: { k: 'array', of: { k: 'f64' } } },
    ]);
  });

  it('reads a record shaped like an error value (status, code, source) as an error', () => {
    const f = fileWith(list(td(4), td(2), td(5), td(8, [...u16(3), ...u16(0), ...pstr('status'), ...u16(1), ...pstr('code'), ...u16(2), ...pstr('source')])));
    expect(readTypeDescriptors(f, { profile: PROFILE })[3]).toEqual({ k: 'error' });
  });

  it('turns an unknown code into void with a warning', () => {
    const warnings: string[] = [];
    const types = readTypeDescriptors(fileWith(list(td(1), td(0x77, [1, 2]), td(7, u16(1)))), { profile: PROFILE, warnings });
    expect(types).toEqual([{ k: 'f64' }, { k: 'void' }, { k: 'array', of: { k: 'void' } }]);
    expect(warnings).toEqual(['Type descriptor 1 has unknown code 0x77; it reads as nothing.']);
  });

  it('turns a damaged, out-of-range or cyclic descriptor into void with a warning', () => {
    const warnings: string[] = [];
    const types = readTypeDescriptors(fileWith(list(td(7, [0]), td(7, u16(9)), td(7, u16(3)), td(7, u16(2)))), { profile: PROFILE, warnings });
    expect(types).toEqual([{ k: 'void' }, { k: 'array', of: { k: 'void' } }, { k: 'array', of: { k: 'array', of: { k: 'void' } } }, { k: 'array', of: { k: 'void' } }]);
    expect(warnings.some((w) => w.startsWith('Type descriptor 0 could not be read'))).toBe(true);
    expect(warnings).toContain('Type descriptor 1 refers to descriptor 9, which does not exist; it reads as nothing.');
    expect(warnings.some((w) => /refers to itself through descriptor/.test(w))).toBe(true);
  });

  it('with the shipped empty profile gives no types and one warning', () => {
    const warnings: string[] = [];
    expect(readTypeDescriptors(fileWith(list(td(1))), { warnings })).toEqual([]);
    expect(warnings).toEqual(['Type descriptors are not decoded yet: its layout is pending licensed fixtures (see docs/interop/vi-format.md).']);
  });

  it('warns when the descriptor block is missing', () => {
    const warnings: string[] = [];
    const f = readRsrc(makeRsrc({ fileType: 'SYN1', creator: 'LFTS', blocks: [{ type: 'XXXX', sections: [{ id: 0, data: new Uint8Array() }] }] }));
    expect(readTypeDescriptors(f, { profile: PROFILE, warnings })).toEqual([]);
    expect(warnings).toEqual(['The file has no type descriptor block (TDSC).']);
  });

  it('warns and gives nothing when the descriptor list itself is damaged', () => {
    const warnings: string[] = [];
    expect(readTypeDescriptors(fileWith(Uint8Array.from([0, 0, 0, 5, 1])), { profile: PROFILE, warnings })).toEqual([]);
    expect(warnings[0]).toMatch(/^The type descriptor list could not be read: /);
  });
});
