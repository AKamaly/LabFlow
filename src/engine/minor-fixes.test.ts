// Minor 1 (an errOut keeps the thrown message) and Minor 3 (long and infinite waits do not fire early).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_TIMER_MS, realClock } from './clock';
import { compile } from './compile';
import type { NodeDef } from './registry';
import { run } from './scheduler';
import { F64, ProgramBuilder, fakeRegistry, memIO, within } from './test-fixtures';

const ROOT = '/p/main.lfp';
const ERR = { k: 'error' } as const;

describe('a node with errOut that throws (Minor 1)', () => {
  it('puts the message in the error cluster source', async () => {
    const boom: NodeDef = { kind: 'test.boom', title: 'Boom', category: 'Dialogs', aliases: [], glyph: '!', effects: 'pure', doc: 'Throws.',
      inputs: [{ id: 'x', label: 'x', type: F64 }], outputs: [{ id: 'errOut', label: 'error out', type: ERR }],
      evaluate: () => { throw new Error('the attribute "gain" is not on this value'); } };
    const doc = new ProgramBuilder('Main').const('c', F64, 1).node('b', 'test.boom', {}, 100).indicator('e', ERR, { x: 200 })
      .wire('c.value', 'b.x').wire('b.errOut', 'e.value').doc;
    const r = compile(ROOT, () => doc, fakeRegistry([boom]));
    if (!r.ok) throw new Error(r.errors.map((e) => e.message).join('\n'));
    const io = memIO();
    expect(await within(1000, run(r.graph, io, 'r1').done)).toMatchObject({ status: 'ok' });
    expect(io.indicator('e')).toEqual({ status: true, code: 5000, source: 'Boom (b): the attribute "gain" is not on this value' });
  });
});

describe('realClock.sleep with long and infinite waits (Minor 3)', () => {
  afterEach(() => vi.useRealTimers());

  it('a wait longer than the timer maximum, or Infinity, does not fire after about 1 ms', async () => {
    const ac = new AbortController();
    let fired = 0;
    void realClock.sleep(MAX_TIMER_MS + 1000, ac.signal).then(() => fired++, () => {});
    void realClock.sleep(Infinity, ac.signal).then(() => fired++, () => {});
    await new Promise((r) => setTimeout(r, 30));
    expect(fired).toBe(0);
    ac.abort();
  });

  it('a long wait is re-armed and fires when it is due; Infinity only ends on abort', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const ac = new AbortController();
    let long = false;
    let forever: string | undefined;
    void realClock.sleep(MAX_TIMER_MS * 2 + 5, ac.signal).then(() => (long = true));
    void realClock.sleep(Infinity, ac.signal).then(() => (forever = 'resolved'), (e: Error) => (forever = e.name));
    await vi.advanceTimersByTimeAsync(MAX_TIMER_MS * 2 + 4);
    expect(long).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(long).toBe(true);
    await vi.advanceTimersByTimeAsync(MAX_TIMER_MS * 3);
    expect(forever).toBeUndefined();
    ac.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(forever).toBe('AbortError');
  });
});
