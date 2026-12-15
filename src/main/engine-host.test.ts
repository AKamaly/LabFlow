import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { ENGINE_BROKEN_MESSAGE, ENGINE_CRASH_MESSAGE, ENGINE_FORCED_MESSAGE, ENGINE_HUNG_MESSAGE, ENGINE_SAFE_MODE_MESSAGE,
  ENGINE_STOPPED_MESSAGE, EngineHost, type EngineChild } from './engine-host';
import type { EngineEvent, EngineRequest } from '../engine/contracts';
import { newProgram } from '../shared/model/schema';

class FakeChild extends EventEmitter implements EngineChild {
  sent: unknown[] = [];
  killed = false;
  postMessage(m: unknown): void {
    this.sent.push(m);
  }
  kill(): boolean {
    this.killed = true;
    this.emit('exit', 0);
    return true;
  }
}

const runReq = (runId: string): Extract<EngineRequest, { t: 'run' }> =>
  ({ t: 'run', runId, root: '/p/a.lfp', docs: { '/p/a.lfp': newProgram('A') }, controls: {}, aliases: {} });

describe('EngineHost', () => {
  it('resolves run() on the finished event and tells listeners', async () => {
    const kids: FakeChild[] = [];
    const host = new EngineHost({ fork: () => { const c = new FakeChild(); kids.push(c); return c; } });
    host.start();
    const seen: EngineEvent[] = [];
    host.on((e) => seen.push(e));
    const req = runReq('r1');
    const p = host.run(req);
    expect(kids[0].sent).toEqual([req]);
    const fin: EngineEvent = { t: 'finished', runId: 'r1', result: { status: 'ok', durationMs: 3 }, indicators: { '/p/a.lfp': { y: 1 } } };
    kids[0].emit('message', fin);
    expect(await p).toEqual({ result: { status: 'ok', durationMs: 3 }, indicators: { '/p/a.lfp': { y: 1 } } });
    expect(seen).toEqual([fin]);
  });

  it('an engine crash during a run resolves it as an error and restarts the engine', async () => {
    vi.useFakeTimers();
    try {
      const kids: FakeChild[] = [];
      const host = new EngineHost({ fork: () => { const c = new FakeChild(); kids.push(c); return c; } });
      host.start();
      const p = host.run(runReq('r1'));
      kids[0].emit('exit', 1);
      const out = await p;
      expect(out.result).toMatchObject({ status: 'error', error: { program: '/p/a.lfp', message: ENGINE_CRASH_MESSAGE } });
      // A request during the restart delay waits for the new engine.
      host.request({ t: 'abort', runId: 'r1' });
      vi.advanceTimersByTime(250);
      expect(kids).toHaveLength(2);
      expect(kids[1].sent).toEqual([{ t: 'abort', runId: 'r1' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stop() does not restart the engine', () => {
    const kids: FakeChild[] = [];
    const host = new EngineHost({ fork: () => { const c = new FakeChild(); kids.push(c); return c; } });
    host.start();
    host.stop();
    expect(kids[0].killed).toBe(true);
    expect(kids).toHaveLength(1);
  });
});

describe('EngineHost restart (I17)', () => {
  it('restart() starts one fresh process, calls onStart, and refuses during a run', () => {
    const kids: FakeChild[] = [];
    const host = new EngineHost({ fork: () => { const c = new FakeChild(); kids.push(c); return c; } });
    let starts = 0;
    host.onStart(() => starts++);
    host.start();
    expect(starts).toBe(1);
    host.restart();
    expect(kids).toHaveLength(2);
    expect(kids[0].killed).toBe(true);
    expect(starts).toBe(2);
    host.request(runReq('r1'));
    expect(host.busy()).toBe(true);
    expect(() => host.restart()).toThrow('Stop the running program first.');
    kids[1].emit('message', { t: 'finished', runId: 'r1', result: { status: 'ok', durationMs: 1 }, indicators: {} });
    expect(host.busy()).toBe(false);
  });
});

describe('EngineHost supervisor', () => {
  const make = (opts: Partial<ConstructorParameters<typeof EngineHost>[0]> = {}) => {
    const kids: FakeChild[] = [];
    const host = new EngineHost({ fork: () => { const c = new FakeChild(); kids.push(c); return c; }, ...opts });
    return { kids, host };
  };

  it('restarts a crashed engine after a growing delay, not at once', () => {
    vi.useFakeTimers();
    try {
      let t = 0;
      const { kids, host } = make({ now: () => t, backoff: { baseMs: 100, maxMs: 1000 }, breaker: { max: 99, stableMs: 60_000 } });
      host.start();
      kids[0].emit('exit', 1);
      expect(kids).toHaveLength(1);
      vi.advanceTimersByTime(99);
      expect(kids).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(kids).toHaveLength(2);
      kids[1].emit('exit', 1);
      vi.advanceTimersByTime(199);
      expect(kids).toHaveLength(2);
      vi.advanceTimersByTime(1);
      expect(kids).toHaveLength(3);
      // An engine that lived long enough resets the count.
      t = 120_000;
      kids[2].emit('exit', 1);
      vi.advanceTimersByTime(100);
      expect(kids).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a crash loop turns packs off once, then stops restarting with a plain message', () => {
    vi.useFakeTimers();
    try {
      const messages: string[] = [];
      const { kids, host } = make({ backoff: { baseMs: 1, maxMs: 1 }, breaker: { max: 3, stableMs: 60_000 }, onCrashLoop: (m) => messages.push(m) });
      host.start();
      for (let i = 0; i < 3; i++) {
        kids[kids.length - 1].emit('exit', 1);
        vi.advanceTimersByTime(5);
      }
      expect(messages).toEqual([ENGINE_SAFE_MODE_MESSAGE]);
      expect(host.safeMode()).toBe(true);
      const before = kids.length;
      for (let i = 0; i < 3; i++) {
        kids[kids.length - 1].emit('exit', 1);
        vi.advanceTimersByTime(5);
      }
      expect(messages).toEqual([ENGINE_SAFE_MODE_MESSAGE, ENGINE_BROKEN_MESSAGE]);
      const spawned = kids.length;
      expect(spawned).toBe(before + 2);
      vi.advanceTimersByTime(60_000);
      expect(kids).toHaveLength(spawned);
      // A run now fails at once with the message, and no engine starts.
      const seen: EngineEvent[] = [];
      host.on((e) => seen.push(e));
      host.request(runReq('r9'));
      expect(seen[0]).toMatchObject({ t: 'finished', runId: 'r9', result: { status: 'error', error: { message: ENGINE_BROKEN_MESSAGE } } });
      expect(kids).toHaveLength(spawned);
      // Changing packs (restart) clears the breaker.
      host.restart();
      expect(host.safeMode()).toBe(false);
      expect(kids).toHaveLength(spawned + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a request after stop() never starts a new engine', () => {
    const { kids, host } = make();
    host.start();
    host.stop();
    host.request({ t: 'printPdfResult', runId: 'r1', reqId: 'q1', ok: true });
    expect(kids).toHaveLength(1);
    const seen: EngineEvent[] = [];
    host.on((e) => seen.push(e));
    host.request(runReq('r2'));
    expect(kids).toHaveLength(1);
    expect(seen[0]).toMatchObject({ t: 'finished', runId: 'r2', result: { status: 'error', error: { message: ENGINE_STOPPED_MESSAGE } } });
  });

  it('the watchdog kills an engine that does not answer a ping and starts a new one', async () => {
    vi.useFakeTimers();
    try {
      const { kids, host } = make({ backoff: { baseMs: 10, maxMs: 10 } });
      host.start();
      const p = host.run(runReq('r1'));
      const alive = host.checkResponsive(500);
      expect(kids[0].sent.at(-1)).toMatchObject({ t: 'ping' });
      vi.advanceTimersByTime(500);
      expect(await alive).toBe(false);
      expect(kids[0].killed).toBe(true);
      expect((await p).result).toMatchObject({ status: 'error', error: { message: ENGINE_HUNG_MESSAGE } });
      vi.advanceTimersByTime(10);
      expect(kids).toHaveLength(2);
      // A healthy engine answers.
      const ok = host.checkResponsive(500);
      const ping = kids[1].sent.at(-1) as { reqId: string };
      kids[1].emit('message', { t: 'pong', reqId: ping.reqId });
      expect(await ok).toBe(true);
      expect(kids[1].killed).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shutdown() aborts every run and waits for it to finish before killing the engine', async () => {
    const { kids, host } = make();
    host.start();
    host.request(runReq('r1'));
    const done = host.shutdown(1000);
    expect(kids[0].sent.at(-1)).toEqual({ t: 'abort', runId: 'r1' });
    expect(kids[0].killed).toBe(false);
    kids[0].emit('message', { t: 'finished', runId: 'r1', result: { status: 'aborted', durationMs: 1 }, indicators: {} });
    await done;
    expect(kids[0].killed).toBe(true);
    expect(kids).toHaveLength(1);
  });

  it('shutdown() gives up waiting after the bound', async () => {
    vi.useFakeTimers();
    try {
      const { kids, host } = make();
      host.start();
      host.request(runReq('r1'));
      const done = host.shutdown(300);
      vi.advanceTimersByTime(300);
      await done;
      expect(kids[0].killed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('kill() fails the active runs with the forced message and starts a fresh engine', async () => {
    const { kids, host } = make();
    host.start();
    const p = host.run(runReq('r1'));
    host.kill();
    expect((await p).result).toMatchObject({ status: 'error', error: { message: ENGINE_FORCED_MESSAGE } });
    expect(kids).toHaveLength(2);
  });
});

describe('EngineHost Stop escalation and out of memory', () => {
  const setup = (abort?: { graceMs?: number; pingMs?: number; maxMs?: number }) => {
    const kids: FakeChild[] = [];
    const host = new EngineHost({ fork: () => { const c = new FakeChild(); kids.push(c); return c; }, ...(abort ? { abort } : {}) });
    host.start();
    return { kids, host };
  };
  const pings = (c: FakeChild) => c.sent.filter((m): m is { t: 'ping'; reqId: string } => (m as { t?: string }).t === 'ping');

  it('a run that ignores Abort and blocks the engine is ended as aborted, and a fresh engine starts', async () => {
    vi.useFakeTimers();
    try {
      const { kids, host } = setup();
      const p = host.run(runReq('r1'));
      host.request({ t: 'abort', runId: 'r1' });
      expect(kids[0].sent).toContainEqual({ t: 'abort', runId: 'r1' });
      await vi.advanceTimersByTimeAsync(1999);
      expect(pings(kids[0])).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(pings(kids[0])).toHaveLength(1);   // a blocked engine never answers
      await vi.advanceTimersByTimeAsync(750);
      expect(kids[0].killed).toBe(true);
      expect(kids).toHaveLength(2);
      const out = await p;
      expect(out.result.status).toBe('aborted');
      expect(out.result.error?.message).toMatch(/did not stop within a few seconds/);
      expect(host.busy()).toBe(false);
      // The app stays usable: the next run goes to the new engine.
      const req = runReq('r2');
      void host.run(req);
      expect(kids[1].sent).toContainEqual(req);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a run that stops in time is never escalated', async () => {
    vi.useFakeTimers();
    try {
      const { kids, host } = setup();
      const p = host.run(runReq('r1'));
      host.request({ t: 'abort', runId: 'r1' });
      kids[0].emit('message', { t: 'finished', runId: 'r1', result: { status: 'aborted', durationMs: 5 }, indicators: {} });
      expect((await p).result).toEqual({ status: 'aborted', durationMs: 5 });
      await vi.advanceTimersByTimeAsync(20_000);
      expect(pings(kids[0])).toHaveLength(0);
      expect(kids[0].killed).toBe(false);
      expect(kids).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('an engine that still answers (cleanup running) gets until maxMs, then is restarted', async () => {
    vi.useFakeTimers();
    try {
      const { kids, host } = setup({ graceMs: 2000, pingMs: 750, maxMs: 10_000 });
      const p = host.run(runReq('r1'));
      host.request({ t: 'abort', runId: 'r1' });
      await vi.advanceTimersByTimeAsync(2000);
      kids[0].emit('message', { t: 'pong', reqId: pings(kids[0])[0].reqId });
      await vi.advanceTimersByTimeAsync(7000);
      expect(kids[0].killed).toBe(false);
      await vi.advanceTimersByTimeAsync(1000);
      expect(kids[0].killed).toBe(true);
      expect((await p).result.status).toBe('aborted');
    } finally {
      vi.useRealTimers();
    }
  });

  it('other runs in the restarted engine end with an error that says why', async () => {
    vi.useFakeTimers();
    try {
      const { host } = setup();
      const stuck = host.run(runReq('r1'));
      const other = host.run({ ...runReq('r2'), root: '/p/b.lfp' });
      host.request({ t: 'abort', runId: 'r1' });
      await vi.advanceTimersByTimeAsync(2750);
      expect((await stuck).result.status).toBe('aborted');
      expect((await other).result).toMatchObject({ status: 'error', error: { program: '/p/b.lfp', message: expect.stringMatching(/another program/) } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('an engine that ran out of memory fails its run with a plain message and restarts at once, not as a crash', async () => {
    const crashLoops: string[] = [];
    const kids: FakeChild[] = [];
    const host = new EngineHost({ fork: () => { const c = new FakeChild(); kids.push(c); return c; }, onCrashLoop: (m) => crashLoops.push(m),
      breaker: { max: 2 } });
    host.start();
    for (let i = 0; i < 3; i++) {
      const p = host.run(runReq(`r${i}`));
      kids[kids.length - 1].emit('exit', 5, { oom: true });
      const out = await p;
      expect(out.result).toMatchObject({ status: 'error', error: { message: expect.stringMatching(/^The program ran out of memory/) } });
    }
    expect(kids).toHaveLength(4);   // restarted each time, at once
    expect(crashLoops).toEqual([]);   // memory is the program's doing, not a pack's: packs stay on
    expect(host.safeMode()).toBe(false);
  });
});
