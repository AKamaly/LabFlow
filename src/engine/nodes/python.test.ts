// Call Python: runs with the local python3 when there is one (skipped with the reason when not), plus the parts
// that need no Python (finding it, values across the bridge, errors before Python starts).
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { commandFromSetting, findPython, fromBridgeJson, probePython, pythonCandidates, toBridgeJson } from '../../io/python/python';
import { makeVariant } from '../../shared/types/variant';
import { packMayUse, requiredPermission } from '../native/policy';
import { resolvePorts } from '../registry';
import { applyRunSecrets } from '../run-env';
import { closeRunHandles } from './handles';
import { openPythonSessions, pythonPath } from './python';
import { runAsync, testRegistry } from './test-helpers';

const python = await findPython();
const why = 'no python3 on this machine, so the live Call Python tests are skipped';
if (!python) console.warn(why);

const dir = mkdtempSync(join(tmpdir(), 'lf-py-'));
writeFileSync(join(dir, 'lab.py'), `
import math
calls = 0
def add(a, b):
    return a + b
def stats(xs):
    return {"n": len(xs), "mean": sum(xs) / len(xs), "max": max(xs)}
def echo(*args):
    return list(args)
def count():
    global calls
    calls += 1
    return calls
def special():
    return [float("nan"), float("inf"), -float("inf"), 2 ** 70, (1, 2), 1 + 2j]
def shout(s):
    print("about to shout")
    return s.upper()
def boom(x):
    return helper(x)
def helper(x):
    raise ValueError("gain must be positive, got %s" % x)
def slow():
    import time
    time.sleep(5)
    return 1
def weird():
    return object()
`);

let run = 0;
const ctx = () => ({ runId: `py-run-${++run}`, programDir: dir });

describe('Call Python without Python', () => {
  it('lists the usual places per platform', () => {
    expect(pythonCandidates('win32').map((c) => [c.cmd, ...c.args].join(' '))).toEqual(['py -3', 'python3', 'python']);
    expect(pythonCandidates('darwin')[0]).toEqual({ cmd: 'python3', args: [] });
    expect(pythonCandidates('linux')[0]).toEqual({ cmd: 'python3', args: [] });
    expect(commandFromSetting('py', 'win32')).toEqual({ cmd: 'py', args: ['-3'] });
    expect(commandFromSetting('"C:\\Python312\\python.exe"', 'win32')).toEqual({ cmd: 'C:\\Python312\\python.exe', args: [] });
  });

  it('runs foreign code, so packs need the native permission', () => {
    expect(packMayUse('py.call', ['files'])).toBe(false);
    expect(requiredPermission('py.call')).toBe('native');
  });

  it('a missing Python is error 6201 with what to do', async () => {
    const r = await runAsync('py.call', { module: 'lab.py', function: 'add', a1: 1, a2: 2 }, { python: '/no/such/python3' }, ctx());
    expect(r.errOut).toMatchObject({ status: true, code: 6201 });
    expect(r.errOut.source).toContain('/no/such/python3');
    expect(r.errOut.source).toContain('Settings');
    expect(await probePython({ cmd: '/no/such/python3', args: [] })).toBeNull();
  });

  it('a missing file or function name is error 6205', async () => {
    expect((await runAsync('py.call', { module: 'none.py', function: 'f' }, {}, ctx())).errOut).toMatchObject({ status: true, code: 6205 });
    expect((await runAsync('py.call', { module: 'lab.py', function: '' }, {}, ctx())).errOut).toMatchObject({ status: true, code: 6205 });
    expect((await runAsync('py.call', { module: 'lab.py', function: 'os.system' }, {}, ctx())).errOut.source).toContain('not a Python function name');
  });

  it('values cross the bridge: big integers exact, NaN and infinities marked, variants as their value', () => {
    expect(toBridgeJson([1.5, 2n ** 70n, NaN, -Infinity, 'a"b', true, null, { x: [1] }, new Uint8Array([1, 2])]))
      .toBe('[1.5,1180591620717411303424,{"__lf_float__":"nan"},{"__lf_float__":"-inf"},"a\\"b",true,null,{"x":[1]},[1,2]]');
    expect(toBridgeJson(makeVariant({ k: 'f64' }, 3))).toBe('3');
    const back = fromBridgeJson('[{"__lf_float__":"nan"},{"__lf_float__":"inf"},{"a":1}]') as unknown[];
    expect(Number.isNaN(back[0])).toBe(true);
    expect(back.slice(1)).toEqual([Infinity, { a: 1 }]);
  });

  it('ports: N optional arguments, result typed by the type setting; the Settings path rides with the run', () => {
    const def = testRegistry().get('py.call')!;
    const r = resolvePorts(def, { args: 2, type: { k: 'f64' } }, { module: { k: 'path' }, function: { k: 'string' }, a1: { k: 'f64' } });
    expect(r).toMatchObject({ inputs: [{ id: 'module' }, { id: 'function' }, { id: 'a1' }, { id: 'a2', optional: true }, { id: 'errIn' }],
      outputs: [{ id: 'result', type: { k: 'f64' } }, { id: 'errOut' }] });
    applyRunSecrets({ pythonPath: '/opt/py/bin/python3' });
    expect(pythonPath()).toBe('/opt/py/bin/python3');
    applyRunSecrets({});
    expect(pythonPath()).toBe('');
  });
});

describe.skipIf(!python)(`Call Python with the local Python (${python ? python.cmd : why})`, () => {
  afterAll(async () => {
    for (let k = 1; k <= run; k++) await closeRunHandles(`py-run-${k}`);
  });

  it('calls a function with numbers, lists and records and gets JSON values back', async () => {
    const c = ctx();
    const sum = await runAsync('py.call', { module: 'lab.py', function: 'add', a1: 2, a2: 3.5 }, { type: { k: 'f64' } }, c);
    expect(sum).toMatchObject({ result: 5.5, errOut: { status: false } });
    const s = await runAsync('py.call', { module: join(dir, 'lab.py'), function: 'stats', a1: [1, 2, 6] }, {}, c);
    expect(s.result.value).toEqual({ n: 3, mean: 3, max: 6 });
    expect(s.result.type).toEqual({ k: 'record', fields: [{ name: 'n', type: { k: 'f64' } }, { name: 'mean', type: { k: 'f64' } }, { name: 'max', type: { k: 'f64' } }] });
    const typed = await runAsync('py.call', { module: 'lab.py', function: 'stats', a1: [1, 2, 6] },
      { type: { k: 'record', fields: [{ name: 'mean', type: { k: 'f64' } }, { name: 'n', type: { k: 'i32' } }] } }, c);
    expect(typed.result).toEqual({ mean: 3, n: 3 });
    const e = await runAsync('py.call', { module: 'lab.py', function: 'echo', a1: 'x', a2: { k: true }, a3: 2n ** 64n }, { args: 4 }, c);
    expect(e.result.value).toEqual(['x', { k: true }, 18446744073709552000]);
    // Unwired arguments at the end are left out; a gap is None.
    expect((await runAsync('py.call', { module: 'lab.py', function: 'echo', a2: 1 }, {}, c)).result.value).toEqual([null, 1]);
    expect((await runAsync('py.call', { module: 'lab.py', function: 'echo' }, {}, c)).result.value).toEqual([]);
  });

  it('keeps one process per run, and closes it when the run ends', async () => {
    const c = ctx();
    const before = openPythonSessions();
    expect((await runAsync('py.call', { module: 'lab.py', function: 'count' }, { type: { k: 'f64' } }, c)).result).toBe(1);
    expect((await runAsync('py.call', { module: 'lab.py', function: 'count' }, { type: { k: 'f64' } }, c)).result).toBe(2);
    expect(openPythonSessions()).toBe(before + 1);
    await closeRunHandles(c.runId);
    expect(openPythonSessions()).toBe(before);
    // A new run starts fresh.
    expect((await runAsync('py.call', { module: 'lab.py', function: 'count' }, { type: { k: 'f64' } }, ctx())).result).toBe(1);
  });

  it('NaN, infinities, tuples and complex numbers come back; print goes to the log', async () => {
    const c = ctx();
    const r = await runAsync('py.call', { module: 'lab.py', function: 'special' }, {}, c);
    const v = r.result.value as unknown[];
    expect(Number.isNaN(v[0])).toBe(true);
    expect(v.slice(1)).toEqual([Infinity, -Infinity, 2 ** 70, [1, 2], { re: 1, im: 2 }]);
    const lines: string[] = [];
    const s = await runAsync('py.call', { module: 'lab.py', function: 'shout', a1: 'hi' }, { type: { k: 'string' } }, { ...c, log: (l: string) => lines.push(l) });
    expect(s.result).toBe('HI');
    await new Promise((res) => setTimeout(res, 100));
    expect(lines).toContain('[python] about to shout');
  });

  it('a Python exception is error 6202 with the type, message and line', async () => {
    const lines: string[] = [];
    const r = await runAsync('py.call', { module: 'lab.py', function: 'boom', a1: -1 }, {}, { ...ctx(), log: (l: string) => lines.push(l) });
    expect(r.errOut).toMatchObject({ status: true, code: 6202 });
    expect(r.errOut.source).toContain('ValueError: gain must be positive, got -1');
    expect(r.errOut.source).toMatch(/lab\.py, line \d+/);
    expect(lines.join('\n')).toContain('Traceback');
    const nf = await runAsync('py.call', { module: 'lab.py', function: 'nope' }, {}, ctx());
    expect(nf.errOut.source).toContain('lab.py has no function named nope');
    const w = await runAsync('py.call', { module: 'lab.py', function: 'weird' }, {}, ctx());
    expect(w.errOut.source).toContain('LabFlow cannot take');
  });

  it('a result of the wrong type is error 6204', async () => {
    const r = await runAsync('py.call', { module: 'lab.py', function: 'shout', a1: 'x' }, { type: { k: 'f64' } }, ctx());
    expect(r.errOut).toMatchObject({ status: true, code: 6204 });
    expect(r.errOut.source).toContain('not number');
  });

  it('a call that runs past the timeout is error 6203 and the next call starts a new process', async () => {
    const c = ctx();
    const t0 = Date.now();
    const r = await runAsync('py.call', { module: 'lab.py', function: 'slow' }, { timeoutMs: 300 }, c);
    expect(r.errOut).toMatchObject({ status: true, code: 6203 });
    expect(Date.now() - t0).toBeLessThan(4000);
    expect((await runAsync('py.call', { module: 'lab.py', function: 'add', a1: 1, a2: 1 }, { type: { k: 'f64' } }, c)).result).toBe(2);
  });

  it('Stop ends a running call', async () => {
    const ac = new AbortController();
    const p = runAsync('py.call', { module: 'lab.py', function: 'slow' }, {}, { ...ctx(), signal: ac.signal });
    setTimeout(() => ac.abort(), 200);
    await expect(p).rejects.toThrow(/stopped/);
  });
});
