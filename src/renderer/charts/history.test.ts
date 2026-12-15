import { describe, expect, it } from 'vitest';
import { appendHistory, emptyHistory, graphData, type HistoryBuffer } from './history';

describe('appendHistory', () => {
  it('keeps the last 1024 of 1500 numbers, in order', () => {
    let buf: HistoryBuffer = emptyHistory();
    for (let i = 0; i < 1500; i++) buf = appendHistory(buf, i, 1024, { nowSec: i });
    expect(buf.x).toHaveLength(1024);
    expect(buf.ys).toHaveLength(1);
    expect(buf.ys[0][0]).toBe(476);
    expect(buf.ys[0][1023]).toBe(1499);
    expect(buf.x[0]).toBe(476);
  });

  it('appends a waveform with times t0 + k*dt', () => {
    const buf = appendHistory(emptyHistory(), { t0: 0, dt: 0.001, y: [1, 2] }, 1024);
    expect(buf.x).toEqual([0, 0.001]);
    expect(buf.ys).toEqual([[1, 2]]);
  });

  it('measures waveform t0 from the run start', () => {
    const buf = appendHistory(emptyHistory(), { t0: 5000, dt: 0.5, y: [1, 2] }, 1024, { runStartMs: 4000 });
    expect(buf.x).toEqual([1, 1.5]);
  });

  it('appends one point per plot for an f64 array', () => {
    let buf = appendHistory(emptyHistory(), [1, 10], 8, { nowSec: 0 });
    buf = appendHistory(buf, [2, 20], 8, { nowSec: 1 });
    expect(buf.ys).toEqual([[1, 2], [10, 20]]);
    expect(buf.x).toEqual([0, 1]);
  });

  it('does not mutate the old buffer and ignores junk', () => {
    const a = appendHistory(emptyHistory(), 1, 4, { nowSec: 0 });
    const b = appendHistory(a, 2, 4, { nowSec: 1 });
    expect(a.x).toEqual([0]);
    expect(appendHistory(b, 'oops', 4)).toBe(b);
  });
});

describe('graphData', () => {
  it('plots an array against its index', () => {
    expect(graphData('graph', [3, 4, 5])).toEqual({ x: [0, 1, 2], ys: [[3, 4, 5]] });
  });
  it('plots a waveform against time', () => {
    expect(graphData('graph', { t0: 0, dt: 0.5, y: [1, 2] })).toEqual({ x: [0, 0.5], ys: [[1, 2]] });
  });
  it('plots a list of waveforms as several series', () => {
    const d = graphData('graph', [{ t0: 0, dt: 1, y: [1, 2, 3] }, { t0: 0, dt: 1, y: [4, 5, 6] }]);
    expect(d.ys).toEqual([[1, 2, 3], [4, 5, 6]]);
  });
  it('plots an xy record', () => {
    expect(graphData('xyGraph', { x: [1, 2], y: [3, 4] })).toEqual({ x: [1, 2], ys: [[3, 4]] });
  });
  it('gives an empty plot for nothing', () => {
    expect(graphData('graph', undefined)).toEqual({ x: [], ys: [] });
  });
});

describe('engine chart batches', () => {
  it('appends every point of an { append } batch in order', () => {
    const b = appendHistory(emptyHistory(), { append: [1, 2, 3] }, 1024);
    expect(b.ys[0]).toEqual([1, 2, 3]);
    expect(b.x).toEqual([0, 1, 2]);
  });
});
