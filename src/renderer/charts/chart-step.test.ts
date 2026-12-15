// I7: a chart appends once per write to its own item, and keeps its history when the run ends.
import { describe, expect, it } from 'vitest';
import { chartStep } from './history';

describe('chartStep', () => {
  it('appends once per tick of its own item, not when another item is written', () => {
    expect(chartStep(null, { value: 1, tick: 1, runId: 'r1' })).toBe('reset');
    expect(chartStep({ value: 1, tick: 1, runId: 'r1' }, { value: 1, tick: 1, runId: 'r1' })).toBe('skip');
    expect(chartStep({ value: 1, tick: 1, runId: 'r1' }, { value: 1, tick: 2, runId: 'r1' })).toBe('append');   // same value, new write
  });
  it('a value change with the same tick (final values at the end) appends nothing', () => {
    expect(chartStep({ value: 1, tick: 4, runId: 'r1' }, { value: 2, tick: 4, runId: 'r1' })).toBe('skip');
  });
  it('clears only when a new run starts', () => {
    expect(chartStep({ value: 1, tick: 4, runId: 'r1' }, { value: 1, tick: 4, runId: 'r1' })).toBe('skip');   // run ended, lastRunId kept
    expect(chartStep({ value: 1, tick: 4, runId: 'r1' }, { value: 9, tick: 1, runId: 'r2' })).toBe('reset');
  });
  it('without ticks (a harness), appends on a value change', () => {
    expect(chartStep({ value: 1 }, { value: 1 })).toBe('skip');
    expect(chartStep({ value: 1 }, { value: 2 })).toBe('append');
  });
});
