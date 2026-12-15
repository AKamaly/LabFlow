// Call Python: runs a function from a .py file in the user's own Python 3 and gives back its result.
// The process (src/io/python/python.ts) starts on the first call of a run and serves every call of that run; it is
// a run handle, so it closes when the run ends or is stopped.
// Error codes: 6201 Python not found, 6202 the function raised, 6203 timed out, 6204 the result does not fit the
// chosen type, 6205 bad input (no such file, no function name).
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { dataTypeSchema } from '../../shared/model/schema';
import { defaultValue, typeLabel, type DataType } from '../../shared/types/datatype';
import { inferType, makeVariant } from '../../shared/types/variant';
import { PythonError, PythonSession, findPython, MISSING_HELP, type PythonCommand } from '../../io/python/python';
import type { NodeContext, NodeDef, NodeRegistry, PortDef } from '../registry';
import { ERR_IN, ERR_OUT, NodeError, guarded } from './errflow';
import { getHandle, putHandle, resolvePath } from './handles';
import { checkJsonValue, JsonMismatch } from './json';

export const PY_ERR = { missing: 6201, raised: 6202, timeout: 6203, result: 6204, input: 6205 } as const;

let pythonSetting = '';

/** The Python path from LabFlow Settings (empty: find Python 3 in the usual places). Main sends it with each run. */
export function setPythonPath(path: string | undefined): void {
  pythonSetting = (path ?? '').trim();
}

export function pythonPath(): string {
  return pythonSetting;
}

const sessions = new Map<string, string>();   // run id + command -> handle id

async function sessionFor(ctx: NodeContext, override: string): Promise<PythonSession> {
  const setting = override.trim() || pythonSetting || process.env['LABFLOW_PYTHON'] || '';
  const cmd: PythonCommand | null = await findPython(setting || undefined);
  if (!cmd) {
    throw new NodeError(PY_ERR.missing, setting
      ? `Python 3 was not found at "${setting}". Check the path in LabFlow Settings, Python (or the node's python setting).`
      : `Python 3 was not found on this computer. ${MISSING_HELP}`);
  }
  const key = `${ctx.runId}\0${cmd.cmd}\0${cmd.args.join(' ')}`;
  const id = sessions.get(key);
  if (id) {
    try {
      const s = getHandle<PythonSession>('python', id);
      if (s.alive) return s;
    } catch { /* closed with its run */ }
    sessions.delete(key);
  }
  const s = new PythonSession(cmd);
  const handleId = putHandle('python', ctx.runId, s, () => {
    s.close();
    if (sessions.get(key) === handleId) sessions.delete(key);
  });
  sessions.set(key, handleId);
  return s;
}

/** How many Python processes are open (for tests). */
export function openPythonSessions(): number {
  return sessions.size;
}

type PyCfg = { args: number; type: DataType; timeoutMs: number; python: string };

const argPorts = (n: number): PortDef[] =>
  Array.from({ length: n }, (_, k) => ({ id: `a${k + 1}`, label: `arg ${k + 1}`, type: { any: true }, optional: true }));

/** Positional arguments: every wired one, with a gap as None; unwired ones at the end are left out. */
function argsOf(i: Record<string, unknown>, n: number): unknown[] {
  const out: unknown[] = [];
  for (let k = 1; k <= n; k++) out.push(i[`a${k}`]);
  while (out.length && out[out.length - 1] === undefined) out.pop();
  return out.map((v) => (v === undefined ? null : v));
}

function shortTrace(tb: string): string {
  // The last frame of the user's code and the error line are enough for the error wire; the log has the rest.
  const lines = tb.trim().split(/\r?\n/).filter((l) => !/^Traceback|bridge|<string>/.test(l));
  const frame = [...lines].reverse().find((l) => /^\s*File "/.test(l));
  const m = frame ? /File "([^"]+)", line (\d+)/.exec(frame) : null;
  return m ? ` (${m[1].split(/[\\/]/).pop()}, line ${m[2]})` : '';
}

const call: NodeDef<PyCfg> = {
  kind: 'py.call', title: 'Call Python', category: 'Program', aliases: ['python', 'python function', 'run python', 'py', 'script', 'call script'], glyph: 'py',
  inputs: (c) => [{ id: 'module', label: 'module file', type: { k: 'path' } }, { id: 'function', label: 'function', type: { k: 'string' } },
    ...argPorts(c.args), ERR_IN],
  outputs: (c) => [{ id: 'result', label: 'result', type: c.type }, ERR_OUT],
  config: z.object({
    args: z.number().int().min(0).max(16).default(3),
    type: dataTypeSchema.default({ k: 'variant' }),
    timeoutMs: z.number().min(100).default(30_000),
    python: z.string().default(''),
  }),
  effects: 'io',
  doc: 'Calls a function in a Python file (module file, a .py path; relative paths start in the program\'s folder) with the wired arguments, and gives back what it returns. Numbers, text, true or false, lists and records go to Python as numbers, str, bool, lists and dicts; a long integer stays exact. Unwired arguments at the end are left out, so the function gets only the ones wired. The result is read as the type in the type setting (a variant by default, which holds whatever came back); NumPy arrays and tuples come back as lists. Python 3 is found in the usual places, or set its path in LabFlow Settings, Python; the python setting on the node overrides both. One Python process serves every call in a run and closes when the run ends. A function that runs longer than the timeout is stopped. print() output goes to the run log. Errors: 6201 Python not found, 6202 the function raised (with the Python error and line), 6203 timeout, 6204 the result does not fit the type, 6205 the file or function name is missing.',
  evaluate: (i, ctx, cfg) => guarded(i, ctx.signal, PY_ERR.raised, { result: defaultValue(cfg.type) }, async () => {
    const fn = String(i.function ?? '').trim();
    if (!fn) throw new NodeError(PY_ERR.input, 'Call Python needs a function name.');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(fn)) throw new NodeError(PY_ERR.input, `"${fn}" is not a Python function name.`);
    let file: string;
    try {
      file = resolvePath(ctx, i.module);
    } catch {
      throw new NodeError(PY_ERR.input, 'Call Python needs the path of a .py file on module file.');
    }
    if (!existsSync(file)) throw new NodeError(PY_ERR.input, `The Python file ${file} does not exist.`);
    const s = await sessionFor(ctx, cfg.python);
    s.log = (line) => ctx.log(`[python] ${line}`);
    let raw: unknown;
    try {
      raw = await s.call(file, fn, argsOf(i, cfg.args), cfg.timeoutMs, ctx.signal);
    } catch (e) {
      if (!(e instanceof PythonError)) throw e;
      if (e.kind === 'raised') {
        if (e.detail) ctx.log(`[python] ${e.detail.trim()}`);
        throw new NodeError(PY_ERR.raised, `Python ${fn}: ${e.message}${shortTrace(e.detail)}`);
      }
      throw new NodeError(e.kind === 'missing' ? PY_ERR.missing : e.kind === 'timeout' ? PY_ERR.timeout : PY_ERR.raised, e.message);
    }
    if (cfg.type.k === 'variant') return { result: makeVariant(inferType(raw), raw) };
    try {
      return { result: checkJsonValue(raw, cfg.type, 'result') };
    } catch (e) {
      if (e instanceof JsonMismatch) throw new NodeError(PY_ERR.result, `Python ${fn} returned a value that is not ${typeLabel(cfg.type)}: ${e.message}. Change the type setting or what the function returns.`);
      throw e;
    }
  }),
};

export function registerPython(reg: NodeRegistry): void {
  reg.register(call);
}
