import { describe, expect, it } from 'vitest';
import { FakeClock } from '../registry';
import { run, runAsync } from './test-helpers';

describe('timing nodes', () => {
  it('time.wait waits on the clock', async () => {
    const clock = new FakeClock(0);
    let done = false;
    const p = runAsync('time.wait', { ms: 500 }, {}, { clock }).then(() => (done = true));
    await clock.advance(499);
    expect(done).toBe(false);
    await clock.advance(1);
    await p;
    expect(done).toBe(true);
  });
  it('time.wait ends at once on abort', async () => {
    const ac = new AbortController();
    const p = runAsync('time.wait', { ms: 60_000 }, {}, { clock: new FakeClock(0), signal: ac.signal });
    const settled = expect(p).rejects.toMatchObject({ name: 'AbortError' });
    ac.abort();
    await settled;
  });
  it('time.tick is ms since run start', () => {
    expect(run('time.tick', {}, {}, { clock: new FakeClock(1500), runStartMs: 1000 })).toEqual({ ms: 500 });
  });
  it('time.now is epoch ms from the clock', () => {
    expect(run('time.now', {}, {}, { clock: new FakeClock(1_700_000_000_123) })).toEqual({ ms: 1_700_000_000_123 });
  });
  it('time.format', () => {
    const ms = Date.UTC(2026, 11, 14, 9, 5, 7, 42);
    expect(run('time.format', { ms })).toEqual({ value: '2026-12-14 09:05:07' });
    expect(run('time.format', { ms }, { pattern: 'DD/MM/YYYY hh:mm:ss.SSS' })).toEqual({ value: '14/12/2026 09:05:07.042' });
    expect(() => run('time.format', { ms: NaN })).toThrow(/valid time/);
  });
});
