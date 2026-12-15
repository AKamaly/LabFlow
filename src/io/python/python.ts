// Calling Python functions from LabFlow: find the user's Python 3, start it with a small bridge script, and send it
// calls as JSON lines. One process serves every call of one run (the Call Python node keeps it as a run handle), so
// a module is imported once per run and calls are fast after the first.
//
// The wire protocol, one JSON object per line:
//   bridge -> LabFlow  {"ready": "3.12.1"} once at start
//   LabFlow -> bridge  {"id": 1, "module": "/abs/file.py", "function": "f", "args": [...]}
//   bridge -> LabFlow  {"id": 1, "ok": true, "result": ...} or {"id": 1, "ok": false, "type": "ValueError", "error": "...", "traceback": "..."}
// Floats JSON cannot hold (NaN and the infinities) travel as {"__lf_float__": "nan" | "inf" | "-inf"} both ways.
// The user's print() output goes to stderr, so it never mixes with the protocol; LabFlow shows it in the run log.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';

export const BRIDGE_SCRIPT = String.raw`
import sys, json, os, math, traceback, importlib.util
_out = sys.stdout
sys.stdout = sys.stderr
_mods = {}

def _load(path):
    path = os.path.abspath(path)
    st = os.stat(path)
    key = (st.st_mtime_ns, st.st_size)
    hit = _mods.get(path)
    if hit is not None and hit[0] == key:
        return hit[1]
    folder = os.path.dirname(path)
    if folder not in sys.path:
        sys.path.insert(0, folder)
    name = "_labflow_mod_%d" % len(_mods)
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ImportError("Python cannot load %s as a module" % path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    _mods[path] = (key, mod)
    return mod

def _dec(o):
    if len(o) == 1 and "__lf_float__" in o:
        return float(o["__lf_float__"])
    return o

def _enc(v):
    if v is None or isinstance(v, (bool, str)):
        return v
    if isinstance(v, int):
        return v
    if isinstance(v, float):
        if math.isfinite(v):
            return v
        return {"__lf_float__": "nan" if v != v else ("inf" if v > 0 else "-inf")}
    if isinstance(v, dict):
        return {str(k): _enc(x) for k, x in v.items()}
    if isinstance(v, (list, tuple, set, frozenset)):
        return [_enc(x) for x in v]
    if isinstance(v, complex):
        return {"re": _enc(v.real), "im": _enc(v.imag)}
    if isinstance(v, (bytes, bytearray)):
        return list(v)
    if hasattr(v, "tolist"):
        return _enc(v.tolist())
    if hasattr(v, "item"):
        return _enc(v.item())
    raise TypeError("the function returned %s, which LabFlow cannot take; return numbers, text, True/False, lists or dicts" % type(v).__name__)

def _send(o):
    _out.write(json.dumps(o, allow_nan=False) + "\n")
    _out.flush()

_send({"ready": sys.version.split()[0]})
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    rid = None
    try:
        req = json.loads(line, object_hook=_dec)
        rid = req.get("id")
        mod = _load(req["module"])
        fn = getattr(mod, req["function"], None)
        if fn is None or not callable(fn):
            raise AttributeError("%s has no function named %s" % (os.path.basename(req["module"]), req["function"]))
        result = _enc(fn(*req.get("args", [])))
        _send({"id": rid, "ok": True, "result": result})
    except BaseException as e:
        _send({"id": rid, "ok": False, "type": type(e).__name__, "error": str(e),
               "traceback": "".join(traceback.format_exception(type(e), e, e.__traceback__))})
`;

/** A way to start Python: the program and any arguments before ours (Windows' launcher needs -3). */
export interface PythonCommand { cmd: string; args: string[] }

export class PythonError extends Error {
  constructor(public kind: 'missing' | 'raised' | 'timeout' | 'protocol', message: string, public detail = '') {
    super(message);
  }
}

export const MISSING_HELP = 'Install Python 3 from python.org, or set the path to python3 (python.exe on Windows) in LabFlow Settings, Python.';

/** Where to look for Python 3 when no path is set, in order. */
export function pythonCandidates(platform: NodeJS.Platform = process.platform): PythonCommand[] {
  if (platform === 'win32') return [{ cmd: 'py', args: ['-3'] }, { cmd: 'python3', args: [] }, { cmd: 'python', args: [] }];
  const fixed = platform === 'darwin'
    ? ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3']
    : ['/usr/bin/python3', '/usr/local/bin/python3'];
  // An app started from the Finder has a short PATH, so the usual install places are tried by full path too.
  return [{ cmd: 'python3', args: [] }, ...fixed.filter((p) => existsSync(p)).map((cmd) => ({ cmd, args: [] }))];
}

/** A user-given path or command; "py" on Windows means the launcher, which needs -3. */
export function commandFromSetting(setting: string, platform: NodeJS.Platform = process.platform): PythonCommand {
  const s = setting.trim().replace(/^"(.*)"$/, '$1');
  if (platform === 'win32' && /^py(\.exe)?$/i.test(s)) return { cmd: s, args: ['-3'] };
  return { cmd: s, args: [] };
}

/** Runs `python -c` to read its version. Resolves null when it does not start or is not Python 3. */
export function probePython(c: PythonCommand, timeoutMs = 8000): Promise<{ version: string; executable: string } | null> {
  return new Promise((resolve) => {
    let out = '';
    let done = false;
    const finish = (v: { version: string; executable: string } | null) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
    let p: ReturnType<typeof spawn>;
    try {
      p = spawn(c.cmd, [...c.args, '-c', 'import sys; print(sys.version_info[0]); print(sys.version.split()[0]); print(sys.executable)'],
        { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    } catch {
      finish(null);
      return;
    }
    const timer = setTimeout(() => { p.kill(); finish(null); }, timeoutMs);
    p.stdout!.setEncoding('utf8');
    p.stdout!.on('data', (d: string) => { out += d; });
    p.on('error', () => finish(null));
    p.on('close', (code) => {
      const [major, version, executable] = out.trim().split(/\r?\n/);
      finish(code === 0 && major === '3' ? { version: version ?? '', executable: executable ?? c.cmd } : null);
    });
  });
}

const found = new Map<string, Promise<PythonCommand | null>>();

/** Finds Python 3: the given path or command if any, else the usual places. The answer is remembered. */
export function findPython(setting?: string, platform: NodeJS.Platform = process.platform): Promise<PythonCommand | null> {
  const key = `${platform}\0${setting ?? ''}`;
  let hit = found.get(key);
  if (!hit) {
    hit = (async () => {
      const list = setting?.trim() ? [commandFromSetting(setting, platform)] : pythonCandidates(platform);
      for (const c of list) if (await probePython(c)) return c;
      return null;
    })();
    found.set(key, hit);
    // A miss is not remembered, so installing Python helps without a restart.
    void hit.then((c) => { if (!c) found.delete(key); });
  }
  return hit;
}

export function forgetFoundPython(): void {
  found.clear();
}

// ---- values across the bridge -------------------------------------------------------------------------------------

/** JSON for the bridge: big integers in full, NaN and infinities as markers, variants as their value. */
export function toBridgeJson(v: unknown): string {
  const enc = (x: unknown): string => {
    if (x === undefined || x === null) return 'null';
    if (typeof x === 'number') {
      if (Number.isFinite(x)) return JSON.stringify(x);
      return `{"__lf_float__":"${Number.isNaN(x) ? 'nan' : x > 0 ? 'inf' : '-inf'}"}`;
    }
    if (typeof x === 'bigint') return x.toString();
    if (typeof x === 'boolean' || typeof x === 'string') return JSON.stringify(x);
    if (x instanceof Uint8Array) return `[${Array.from(x).join(',')}]`;
    if (Array.isArray(x)) return `[${x.map(enc).join(',')}]`;
    if (typeof x === 'object') {
      const o = x as Record<string, unknown>;
      // A variant travels as the value it holds.
      if ('type' in o && 'value' in o && o.type && typeof o.type === 'object' && typeof (o.type as { k?: unknown }).k === 'string') return enc(o.value);
      return `{${Object.entries(o).filter(([, y]) => y !== undefined && typeof y !== 'function').map(([k, y]) => `${JSON.stringify(k)}:${enc(y)}`).join(',')}}`;
    }
    return 'null';
  };
  return enc(v);
}

export function fromBridgeJson(text: string): unknown {
  return JSON.parse(text, (_k, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const keys = Object.keys(v);
      if (keys.length === 1 && keys[0] === '__lf_float__') return v.__lf_float__ === 'nan' ? NaN : v.__lf_float__ === 'inf' ? Infinity : -Infinity;
    }
    return v;
  });
}

// ---- the session --------------------------------------------------------------------------------------------------

interface Pending { resolve: (v: unknown) => void; reject: (e: Error) => void }

/** One Python process running the bridge. Calls are answered in order. */
export class PythonSession {
  private proc: ChildProcessWithoutNullStreams;
  private buf = '';
  private errTail = '';
  private pending = new Map<number, Pending>();
  private seq = 0;
  private ready: Promise<string>;
  private closed = false;
  /** Where the user's print() lines go. The node points it at the calling node's log. */
  log: (line: string) => void = () => {};

  constructor(readonly command: PythonCommand) {
    let readyOk!: (v: string) => void;
    let readyFail!: (e: Error) => void;
    this.ready = new Promise((res, rej) => { readyOk = res; readyFail = rej; });
    this.ready.catch(() => undefined);
    this.proc = spawn(command.cmd, [...command.args, '-u', '-c', BRIDGE_SCRIPT], {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stderr.setEncoding('utf8');
    let started = false;
    this.proc.stdout.on('data', (d: string) => {
      this.buf += d;
      let nl: number;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        let msg: { ready?: string; id?: number; ok?: boolean; result?: unknown; type?: string; error?: string; traceback?: string };
        try {
          msg = fromBridgeJson(line) as typeof msg;
        } catch {
          continue;
        }
        if (msg.ready !== undefined) { started = true; readyOk(String(msg.ready)); continue; }
        const p = msg.id !== undefined ? this.pending.get(msg.id) : undefined;
        if (!p) continue;
        this.pending.delete(msg.id!);
        if (msg.ok) p.resolve(msg.result);
        else p.reject(new PythonError('raised', `${msg.type ?? 'Error'}: ${msg.error ?? ''}`, msg.traceback ?? ''));
      }
    });
    this.proc.stderr.on('data', (d: string) => {
      this.errTail = (this.errTail + d).slice(-4000);
      for (const line of d.split(/\r?\n/)) if (line.trim()) this.log(line);
    });
    this.proc.stdin.on('error', () => undefined);
    this.proc.on('error', (e: NodeJS.ErrnoException) => {
      const err = e.code === 'ENOENT'
        ? new PythonError('missing', `Python was not found at "${command.cmd}". ${MISSING_HELP}`)
        : new PythonError('missing', `Python could not start: ${e.message}`);
      readyFail(err);
      this.failAll(err);
    });
    this.proc.on('close', (code) => {
      this.closed = true;
      const tail = this.errTail.trim().split(/\r?\n/).slice(-3).join(' ');
      const err = started
        ? new PythonError('protocol', `The Python process stopped${code !== null ? ` (exit code ${code})` : ''}.${tail ? ` ${tail}` : ''}`)
        : new PythonError('missing', `"${command.cmd}" did not start the LabFlow bridge. LabFlow needs Python 3.${tail ? ` It said: ${tail}` : ''}`);
      readyFail(err);
      this.failAll(err);
    });
  }

  private failAll(e: Error): void {
    for (const p of this.pending.values()) p.reject(e);
    this.pending.clear();
  }

  get alive(): boolean {
    return !this.closed;
  }

  /** The Python version, once the bridge is up. */
  started(timeoutMs = 20_000): Promise<string> {
    return withTimeout(this.ready, timeoutMs, () => {
      this.close();
      return new PythonError('timeout', `Python did not start within ${Math.round(timeoutMs / 1000)} s.`);
    });
  }

  async call(module: string, fn: string, args: unknown[], timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
    await this.started();
    if (this.closed) throw new PythonError('protocol', 'The Python process has stopped.');
    const id = ++this.seq;
    const answer = new Promise<unknown>((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.proc.stdin.write(`{"id":${id},"module":${JSON.stringify(module)},"function":${JSON.stringify(fn)},"args":${toBridgeJson(args)}}\n`);
    const onAbort = () => {
      const p = this.pending.get(id);
      this.pending.delete(id);
      this.close();
      const e = new Error('The run was stopped.');
      e.name = 'AbortError';
      p?.reject(e);
    };
    if (signal?.aborted) onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      return await withTimeout(answer, timeoutMs, () => {
        this.pending.delete(id);
        this.close();
        return new PythonError('timeout', `${fn} did not return within ${formatSeconds(timeoutMs)}, so LabFlow stopped its Python process. Raise the timeout setting if it needs longer.`);
      });
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try { this.proc.stdin.end(); } catch { /* already gone */ }
    this.proc.kill();
    this.failAll(new PythonError('protocol', 'The Python process was closed.'));
  }
}

const formatSeconds = (ms: number): string => (ms % 1000 === 0 ? `${ms / 1000} s` : `${(ms / 1000).toFixed(1)} s`);

function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  if (!(ms > 0) || !Number.isFinite(ms)) return p;
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(onTimeout()), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
