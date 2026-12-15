import { describe, expect, it } from 'vitest';
import { makeRunGuard, stopPrompt } from './run-guard';

const STOP_AND_CLOSE = 'Stop the run and close?';
const STOP_AND_QUIT = 'Stop the run and quit?';

function fakeHost(runs: Record<string, string[]>) {
  const stopped: string[][] = [];
  return {
    stopped,
    runsOf: (docId: string) => runs[docId] ?? [],
    stopRuns: async (ids: string[]) => {
      stopped.push(ids);
      for (const k of Object.keys(runs)) runs[k] = runs[k].filter((r) => !ids.includes(r));
    },
  };
}

describe('run guard', () => {
  it('a doc with no run closes without a prompt', async () => {
    const asked: unknown[] = [];
    const guard = makeRunGuard({ runHost: fakeHost({}), nameOf: () => 'A', ask: async (p) => (asked.push(p), true) });
    expect(await guard(['d1'])).toBe(true);
    expect(asked).toEqual([]);
  });

  it('asks "Stop the run and close?", then aborts and waits for the run', async () => {
    const host = fakeHost({ d1: ['r1'] });
    const asked: { message: string }[] = [];
    const guard = makeRunGuard({ runHost: host, nameOf: () => 'PSU Ramp', ask: async (p) => (asked.push(p), true) });
    expect(await guard(['d1'])).toBe(true);
    expect(asked[0].message).toBe(STOP_AND_CLOSE);
    expect(host.stopped).toEqual([['r1']]);
  });

  it('Cancel keeps the doc open and aborts nothing', async () => {
    const host = fakeHost({ d1: ['r1'] });
    const guard = makeRunGuard({ runHost: host, nameOf: () => 'A', ask: async () => false });
    expect(await guard(['d1'])).toBe(false);
    expect(host.stopped).toEqual([]);
  });

  it('quit asks once for every running program', async () => {
    const host = fakeHost({ d1: ['r1'], d2: ['r2'], d3: [] });
    const asked: { message: string; detail: string }[] = [];
    const names: Record<string, string> = { d1: 'A', d2: 'B', d3: 'C' };
    const guard = makeRunGuard({ runHost: host, nameOf: (d) => names[d], ask: async (p) => (asked.push(p), true) });
    expect(await guard(['d1', 'd2', 'd3'], 'quit')).toBe(true);
    expect(asked).toHaveLength(1);
    expect(asked[0].message).toBe(STOP_AND_QUIT);
    expect(asked[0].detail).toContain('"A", "B" are running.');
    expect(host.stopped).toEqual([['r1', 'r2']]);
  });

  it('the prompt has no em dash', () => {
    const p = stopPrompt(['A'], 'close');
    expect(JSON.stringify(p)).not.toMatch(/—/);
  });
});
