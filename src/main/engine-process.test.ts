// The engine process wrapper, with fakes and with real Node processes. A real child that
// spins in a synchronous loop never reads Abort; Stop must still end the run by killing it. A real child that fills
// its capped heap must be reported as out of memory, not as a generic crash.
import { fork, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import { EngineHost, type EngineChild } from './engine-host';
import { engineHeapMb, forkEngineProcess, heapArgs, isOomText, type UtilityLike } from './engine-process';
import { newProgram } from '../shared/model/schema';
import type { EngineRequest } from '../engine/contracts';

class FakeUtility extends EventEmitter implements UtilityLike {
  stdout = new PassThrough();
  stderr = new PassThrough();
  sent: unknown[] = [];
  postMessage(m: unknown): void {
    this.sent.push(m);
  }
  kill(): boolean {
    return true;
  }
}

describe('engine process options', () => {
  it('caps the heap at half the memory, between 1 and 4 GB, through --js-flags', () => {
    const GB = 1024 ** 3;
    expect(engineHeapMb({ totalBytes: 16 * GB })).toBe(4096);
    expect(engineHeapMb({ totalBytes: 4 * GB })).toBe(2048);
    expect(engineHeapMb({ totalBytes: 1 * GB })).toBe(1024);
    expect(engineHeapMb({ totalBytes: 16 * GB, env: { LABFLOW_ENGINE_HEAP_MB: '96' } })).toBe(96);
    expect(engineHeapMb({ totalBytes: 16 * GB, env: { LABFLOW_ENGINE_HEAP_MB: 'lots' } })).toBe(4096);
    expect(heapArgs(2048)).toEqual(['--js-flags=--max-old-space-size=2048']);
  });

  it('knows the out-of-memory lines of V8 and Electron', () => {
    expect(isOomText('FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory')).toBe(true);
    expect(isOomText('[1:2:ERROR:node_bindings.cc(195)] OOM error in V8: CALL_AND_RETRY_LAST Allocation failed')).toBe(true);
    expect(isOomText('Run engine started.')).toBe(false);
  });
});

describe('forkEngineProcess with a fake utility process', () => {
  it('forks with the service name, piped output and the heap flag, and logs each output line', () => {
    let opts: unknown;
    const u = new FakeUtility();
    const lines: string[] = [];
    forkEngineProcess({ fork: (o) => { opts = o; return u; }, heapMb: 1234, log: (level, l) => lines.push(`${level}:${l}`) });
    expect(opts).toEqual({ serviceName: 'LabFlow Engine', stdio: 'pipe', execArgv: ['--js-flags=--max-old-space-size=1234'] });
    u.stdout.write('hello\nwor');
    u.stdout.write('ld\n');
    u.stderr.write('oops\n');
    expect(lines).toEqual(['info:hello', 'info:world', 'error:oops']);
  });

  it('an exit after the out-of-memory line reports oom, even when stderr ends after the exit', async () => {
    const u = new FakeUtility();
    const child = forkEngineProcess({ fork: () => u, heapMb: 64 });
    const exits: unknown[] = [];
    child.on('exit', (code, info) => exits.push([code, info]));
    u.emit('exit', 5);
    expect(exits).toEqual([]);   // waits for the rest of stderr
    u.stderr.write('<--- Last few GCs --->\nFATAL ERROR: JavaScript heap out of memory\n');
    u.stderr.end();
    await new Promise((r) => setTimeout(r, 10));
    expect(exits).toEqual([[5, { oom: true }]]);
  });

  it('an ordinary crash is not oom, and an exit never waits long for stderr', async () => {
    const u = new FakeUtility();
    const child = forkEngineProcess({ fork: () => u, heapMb: 64, drainMs: 20 });
    const exits: unknown[] = [];
    child.on('exit', (code, info) => exits.push([code, info]));
    u.emit('exit', 1);
    await new Promise((r) => setTimeout(r, 60));
    expect(exits).toEqual([[1, { oom: false }]]);
  });

  it('takes Electron\'s own out-of-memory report into account', async () => {
    const u = new FakeUtility();
    const child = forkEngineProcess({ fork: () => u, heapMb: 64, drainMs: 5, recentOomReport: () => true });
    const exits: unknown[] = [];
    child.on('exit', (code, info) => exits.push([code, info]));
    u.emit('exit', 5);
    await new Promise((r) => setTimeout(r, 30));
    expect(exits).toEqual([[5, { oom: true }]]);
  });
});

// ---- Real processes -----------------------------------------------------------------------------------------------

const dir = mkdtempSync(join(tmpdir(), 'lf-engine-proc-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
/** A stand-in engine: answers pings, and on `run` either spins for ever or fills its heap. */
const script = join(dir, 'engine.cjs');
writeFileSync(script, `
process.on('message', (m) => {
  if (m.t === 'ping') process.send({ t: 'pong', reqId: m.reqId });
  if (m.t === 'run' && m.root === 'spin') { for (;;) {} }
  if (m.t === 'run' && m.root === 'fill') { const a = []; for (;;) a.push({ x: new Array(1000).fill(Math.random()) }); }
});
`);

/** child_process.fork as the UtilityLike the wrapper expects. */
function nodeUtility(o: { execArgv: string[] }): UtilityLike & { proc: ChildProcess } {
  // --js-flags is Electron's spelling; a plain Node child takes the V8 flag directly.
  const execArgv = o.execArgv.map((a) => a.replace(/^--js-flags=/, ''));
  const proc = fork(script, [], { execArgv, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  return {
    proc,
    postMessage: (m) => { if (proc.connected) proc.send(m as object); },
    on: (event: string, l: (...a: never[]) => void) => (event === 'exit' ? proc.on('exit', (code) => (l as (c: number) => void)(code ?? -1)) : proc.on('message', l as (m: unknown) => void)),
    kill: () => proc.kill('SIGKILL'),
    stdout: proc.stdout,
    stderr: proc.stderr,
  } as UtilityLike & { proc: ChildProcess };
}

const runReq = (runId: string, root: string): Extract<EngineRequest, { t: 'run' }> =>
  ({ t: 'run', runId, root, docs: { [root]: newProgram('A') }, controls: {}, aliases: {} });

describe('real engine processes', () => {
  it('Stop ends a run whose node spins in a synchronous loop: the process is killed and a fresh one starts', async () => {
    const procs: ChildProcess[] = [];
    const host = new EngineHost({
      fork: (): EngineChild => forkEngineProcess({ fork: (o) => { const u = nodeUtility(o); procs.push(u.proc); return u; }, heapMb: 256 }),
      abort: { graceMs: 300, pingMs: 300 },
    });
    host.start();
    expect(await host.checkResponsive(2000)).toBe(true);
    const done = host.run(runReq('r1', 'spin'));
    await new Promise((r) => setTimeout(r, 200));
    const t0 = Date.now();
    host.request({ t: 'abort', runId: 'r1' });
    const out = await done;
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(out.result.status).toBe('aborted');
    await new Promise<void>((r) => (procs[0].exitCode !== null || procs[0].signalCode ? r() : procs[0].once('exit', () => r())));
    expect(procs[0].signalCode).toBe('SIGKILL');
    // The new engine answers.
    expect(procs).toHaveLength(2);
    expect(await host.checkResponsive(2000)).toBe(true);
    host.stop();
  }, 15_000);

  it('a run that fills the capped heap ends with "The program ran out of memory" and the engine restarts', async () => {
    const procs: ChildProcess[] = [];
    const host = new EngineHost({
      fork: (): EngineChild => forkEngineProcess({ fork: (o) => { const u = nodeUtility(o); procs.push(u.proc); return u; }, heapMb: 48 }),
    });
    host.start();
    const out = await host.run(runReq('r1', 'fill'));
    expect(out.result).toMatchObject({ status: 'error', error: { message: expect.stringMatching(/^The program ran out of memory/) } });
    expect(procs).toHaveLength(2);
    expect(await host.checkResponsive(2000)).toBe(true);
    host.stop();
  }, 30_000);
});
