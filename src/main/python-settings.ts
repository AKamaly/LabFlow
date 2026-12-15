// Settings > Python. The Python path lives in settings.json as "pythonPath" (empty: LabFlow finds
// Python 3 itself). Main keeps the value in memory so each run request carries it to the engine (RunSecrets), and
// answers the Settings window's get, set and check.
import { ipcMain } from 'electron';
import { findPython, forgetFoundPython, probePython, type PythonCommand } from '../io/python/python';
import { IPC, type LfResult, type PythonCheck } from '../shared/ipc';
import type { SettingsStore } from './settings';

export class PythonSettings {
  private value = '';
  private loaded: Promise<void>;

  constructor(private readonly store: Pick<SettingsStore, 'load' | 'update'>) {
    this.loaded = store.load().then((d) => {
      this.value = typeof d['pythonPath'] === 'string' ? d['pythonPath'].trim() : '';
    }, () => undefined);
  }

  /** The saved path, or '' (find Python 3 automatically). */
  current(): string {
    return this.value;
  }

  async get(): Promise<string> {
    await this.loaded;
    return this.value;
  }

  async set(path: string): Promise<string> {
    await this.loaded;
    const v = String(path ?? '').trim();
    if (/[\r\n]/.test(v)) throw new Error('The Python path must be one line.');
    await this.store.update((d) => {
      const next = { ...d };
      if (v) next['pythonPath'] = v;
      else delete next['pythonPath'];
      return next;
    });
    this.value = v;
    forgetFoundPython();
    return v;
  }

  /** Finds the Python the setting (or `path`, when given) points at, and its version. */
  async check(path?: string): Promise<PythonCheck> {
    await this.loaded;
    const setting = (path ?? this.value).trim();
    forgetFoundPython();
    const cmd: PythonCommand | null = await findPython(setting || undefined);
    const info = cmd ? await probePython(cmd) : null;
    if (!cmd || !info) {
      throw new Error(setting
        ? `Python 3 was not found at "${setting}".`
        : 'Python 3 was not found. Install it from python.org, or enter the path to python3 (python.exe on Windows).');
    }
    return { version: info.version, executable: info.executable, automatic: !setting };
  }
}

export function registerPythonIpc(settings: PythonSettings): void {
  const wrap = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (_e: unknown, ...a: A): Promise<LfResult<R>> => {
    try {
      return { ok: true, value: await fn(...a) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  };
  ipcMain.handle(IPC.pythonGet, wrap(() => settings.get()));
  ipcMain.handle(IPC.pythonSet, wrap((path: string) => settings.set(String(path ?? ''))));
  ipcMain.handle(IPC.pythonCheck, wrap((path?: string) => settings.check(path === undefined ? undefined : String(path))));
}
