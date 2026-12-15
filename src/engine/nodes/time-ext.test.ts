import { describe, expect, it } from 'vitest';
import { FakeClock } from '../registry';
import { run } from './test-helpers';

const T = Date.UTC(2026, 11, 14, 9, 8, 7, 654);

describe('time nodes (more)', () => {
  it('toParts in UTC', () => {
    expect(run('time.toParts', { t: T })).toEqual({ parts: { year: 2026, month: 12, day: 14, hour: 9, minute: 8, second: 7, ms: 654 } });
  });
  it('toParts in local time matches Date', () => {
    const d = new Date(T);
    expect(run('time.toParts', { t: T }, { zone: 'local' }).parts).toEqual({
      year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds(), ms: 654,
    });
  });
  it('fromParts inverts toParts, in both zones', () => {
    for (const zone of ['utc', 'local']) {
      const parts = run('time.toParts', { t: T }, { zone }).parts;
      expect(run('time.fromParts', { parts }, { zone })).toEqual({ t: T });
    }
  });
  it('fromParts normalizes overflow and handles small years', () => {
    const p = { year: 2026, month: 1, day: 32, hour: 25, minute: 0, second: 0, ms: 0 };
    expect(run('time.fromParts', { parts: p })).toEqual({ t: Date.UTC(2026, 1, 2, 1, 0, 0, 0) });
    const d = new Date(0);
    d.setUTCFullYear(50, 0, 1);
    d.setUTCHours(0, 0, 0, 0);
    expect(run('time.fromParts', { parts: { ...p, year: 50, month: 1, day: 1, hour: 0 } }).t).toBe(d.getTime());
  });
  it('add and diff', () => {
    expect(run('time.add', { t: 1000, ms: 500 })).toEqual({ t: 1500 });
    expect(run('time.add', { t: 1000, ms: -2000 })).toEqual({ t: -1000 });
    expect(run('time.diff', { a: 5000, b: 2000 })).toEqual({ ms: 3000 });
    expect(run('time.diff', { a: 2000, b: 5000 })).toEqual({ ms: -3000 });
  });
  it('parse ISO 8601', () => {
    expect(run('time.parse', { text: '2026-12-14T09:08:07.654Z' })).toEqual({ t: T, ok: true });
    expect(run('time.parse', { text: '2026-12-14T09:08:07Z' })).toEqual({ t: T - 654, ok: true });
    expect(run('time.parse', { text: '2026-12-14T10:08:07+01:00' })).toEqual({ t: T - 654, ok: true });
    expect(run('time.parse', { text: '2026-12-14T04:08:07-05:00' })).toEqual({ t: T - 654, ok: true });
    expect(run('time.parse', { text: '2026-12-14' })).toEqual({ t: Date.UTC(2026, 11, 14), ok: true });
    expect(run('time.parse', { text: '2026-12-14T09:08' })).toEqual({ t: Date.UTC(2026, 11, 14, 9, 8), ok: true });
    expect(run('time.parse', { text: '2026-12-14 09:08:07' })).toEqual({ t: T - 654, ok: true });
    expect(run('time.parse', { text: ' 2026-12-14 ' })).toEqual({ t: Date.UTC(2026, 11, 14), ok: true });
  });
  it('parse without a zone is UTC by default and local on request', () => {
    const local = new Date(2026, 11, 14, 9, 8, 7).getTime();
    expect(run('time.parse', { text: '2026-12-14T09:08:07' }, { zone: 'local' })).toEqual({ t: local, ok: true });
  });
  it('parse rejects bad text and impossible dates', () => {
    for (const bad of ['', 'yesterday', '2026-13-01', '2026-02-30', '2026-12-14T25:00:00Z', '14/12/2026', '2026-12-14T09:08:07+25:00']) {
      expect(run('time.parse', { text: bad }), bad).toEqual({ t: 0, ok: false });
    }
  });
  it('elapsed counts from a start time on the run clock', () => {
    const clock = new FakeClock(10_000);
    expect(run('time.elapsed', { start: 4000, target: 5000 }, {}, { clock })).toEqual({ elapsed: 6000, reached: true });
    expect(run('time.elapsed', { start: 4000, target: 7000 }, {}, { clock })).toEqual({ elapsed: 6000, reached: false });
    expect(run('time.elapsed', { start: 4000, target: 6000 }, {}, { clock })).toEqual({ elapsed: 6000, reached: true });
    expect(run('time.elapsed', { start: 4000 }, {}, { clock })).toEqual({ elapsed: 6000, reached: false });
  });
});
