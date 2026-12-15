import { describe, expect, it } from 'vitest';
import { CATEGORIES, NodeRegistry, resolvePorts } from '../registry';
import { registerAll } from './index';

const A5 = `num.add num.sub num.mul num.div num.quotRem num.inc num.dec num.neg num.abs num.round num.sqrt num.pow num.min num.max num.random
bool.and bool.or bool.xor bool.not cmp.eq cmp.ne cmp.gt cmp.ge cmp.lt cmp.le cmp.inRange cmp.select
str.concat str.length str.format str.parseNumber str.fromNumber str.split str.replace str.upper str.lower str.trim str.match
arr.build arr.index arr.subset arr.length arr.init arr.insert arr.delete arr.sort arr.reverse arr.minMax arr.sum arr.mean arr.stdev
rec.bundle rec.unbundle err.make err.merge err.clear err.text time.wait time.tick time.now time.format`.split(/\s+/);

describe('registerAll', () => {
  const reg = new NodeRegistry();
  registerAll(reg);
  it('registers every A5 kind in these categories', () => {
    expect(A5.filter((k) => !reg.get(k))).toEqual([]);
  });
  it('every def has a doc, glyph, known category and no em dash', () => {
    for (const d of reg.list()) {
      expect(d.doc.length, d.kind).toBeGreaterThan(15);
      expect(d.glyph, d.kind).toBeTruthy();
      expect(CATEGORIES, d.kind).toContain(d.category);
      expect(d.doc + d.title, d.kind).not.toContain('—');
    }
  });
  it('aliases from the plan are present', () => {
    expect(reg.get('num.add')!.aliases).toEqual(expect.arrayContaining(['+', 'add', 'plus', 'sum']));
    expect(reg.get('num.mul')!.aliases).toEqual(expect.arrayContaining(['*', 'x', 'times']));
    expect(reg.get('cmp.ge')!.aliases).toContain('>=');
    expect(reg.get('bool.not')!.aliases).toEqual(expect.arrayContaining(['!', 'invert']));
  });
  it('default config resolves ports for common wirings', () => {
    const f = { k: 'f64' } as const;
    expect(resolvePorts(reg.get('num.add')!, {}, { a: f, b: f })).toMatchObject({ outputs: [{ type: f }] });
    expect(resolvePorts(reg.get('cmp.inRange')!, {}, { lo: f, x: f, hi: f })).toMatchObject({ outputs: [{ id: 'inRange' }, { id: 'coerced', type: f }] });
    expect(resolvePorts(reg.get('str.concat')!, {}, {})).toMatchObject({ inputs: [{ id: 'in0' }, { id: 'in1' }] });
    expect(resolvePorts(reg.get('arr.index')!, {}, { arr: { k: 'array', of: f } })).toMatchObject({ outputs: [{ type: f }] });
    expect(resolvePorts(reg.get('cmp.select')!, {}, { s: { k: 'bool' }, t: f, f })).toMatchObject({ outputs: [{ type: f }] });
  });
});
