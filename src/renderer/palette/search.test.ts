import { describe, expect, it } from 'vitest';
import { fuzzyScore, searchCatalog, type CatalogEntry } from './search';

const e = (id: string, title: string, aliases: string[], category = 'Math', kind: CatalogEntry['kind'] = 'node'): CatalogEntry =>
  ({ id, title, aliases, category, kind });

const entries: CatalogEntry[] = [
  e('num.add', 'Add', ['+', 'plus', 'sum']),
  e('num.sub', 'Subtract', ['-', 'minus']),
  e('num.inc', 'Increment', ['++', 'plus one']),
  e('time.wait', 'Wait', ['delay', 'sleep'], 'Timing'),
  e('time.tick', 'Tick Count', ['ms', 'timer'], 'Timing'),
  e('instr.queryNumber', 'Query Number', ['dmm read', 'measure'], 'Instruments'),
  e('instr.query', 'Query', ['ask'], 'Instruments'),
  e('str.concat', 'Concatenate', ['join'], 'Text'),
  e('led', 'LED', [], 'Outputs', 'control'),
  e('sub:./filter.lfp', 'Filter', [], 'Subprograms', 'sub'),
];

describe('fuzzyScore', () => {
  it('is 0 when the query is not a subsequence', () => {
    expect(fuzzyScore('xz', 'Add')).toBe(0);
    expect(fuzzyScore('adda', 'Add')).toBe(0);
  });
  it('rewards prefixes, word starts and runs', () => {
    expect(fuzzyScore('wa', 'Wait')).toBeGreaterThan(fuzzyScore('wa', 'Tower Alarm'));
    expect(fuzzyScore('qn', 'Query Number')).toBeGreaterThan(fuzzyScore('qn', 'Equine'));
  });
  it('is case blind', () => {
    expect(fuzzyScore('LED', 'led')).toBeGreaterThan(0);
  });
});

describe('searchCatalog', () => {
  it("puts num.add first for '+'", () => {
    expect(searchCatalog('+', entries)[0].id).toBe('num.add');
  });
  it("puts time.wait first for 'wait'", () => {
    expect(searchCatalog('wait', entries)[0].id).toBe('time.wait');
  });
  it("finds instr.queryNumber for 'dmm' through its alias", () => {
    expect(searchCatalog('dmm', entries).map((x) => x.id)).toContain('instr.queryNumber');
  });
  it("matches 'qn' to instr.queryNumber by word starts", () => {
    expect(searchCatalog('qn', entries)[0].id).toBe('instr.queryNumber');
  });
  it('returns at most 20 and breaks ties by title', () => {
    const many = Array.from({ length: 30 }, (_, i) => e(`n${i}`, `Node ${String(29 - i).padStart(2, '0')}`, []));
    const out = searchCatalog('node', many);
    expect(out).toHaveLength(20);
    expect(out[0].title).toBe('Node 00');
  });
  it('finds subprograms', () => {
    expect(searchCatalog('filt', entries)[0].kind).toBe('sub');
  });
});
