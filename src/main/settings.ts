// App settings, stored as JSON in <appData>/settings.json (app-data.ts: ~/Library/Application Support/LabFlow on the
// Mac, %APPDATA%\LabFlow on Windows).
import fs from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { writeAtomic } from './files';
import { appDataDir } from './app-data';

export interface SettingsData {
  recentFiles: string[];
  [key: string]: unknown;
}

export function defaultSettingsPath(): string {
  return join(appDataDir(), 'settings.json');
}

/**
 * One writer per settings file: recent files, the Classic layout and the pack states each have
 * their own SettingsStore, all on settings.json. Every update of one file runs in a single queue, so a read, change
 * and write never interleaves with another and no update is lost.
 */
const queues = new Map<string, Promise<unknown>>();

function serial<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(file) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.catch(() => undefined);
  queues.set(file, tail);
  void tail.then(() => {
    if (queues.get(file) === tail) queues.delete(file);
  });
  return next;
}

export class SettingsStore {
  constructor(readonly file: string = defaultSettingsPath()) {}

  async load(): Promise<SettingsData> {
    try {
      const raw = JSON.parse(await fs.promises.readFile(this.file, 'utf8')) as unknown;
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const data = raw as Partial<SettingsData>;
        const recentFiles = Array.isArray(data.recentFiles) ? data.recentFiles.filter((x): x is string => typeof x === 'string') : [];
        return { ...data, recentFiles };
      }
    } catch {
      // Missing or unreadable settings start empty.
    }
    return { recentFiles: [] };
  }

  async save(data: SettingsData): Promise<void> {
    await serial(resolve(this.file), () => this.write(data));
  }

  private async write(data: SettingsData): Promise<void> {
    await fs.promises.mkdir(dirname(this.file), { recursive: true });
    await writeAtomic(this.file, JSON.stringify(data, null, 2) + '\n');
  }

  async update(fn: (data: SettingsData) => SettingsData): Promise<SettingsData> {
    return serial(resolve(this.file), async () => {
      const next = fn(await this.load());
      await this.write(next);
      return next;
    });
  }
}

/** The recent files list: newest first, no duplicates, at most 15. */
export class RecentFiles {
  static readonly MAX = 15;

  constructor(private readonly store: SettingsStore = new SettingsStore()) {}

  async list(): Promise<string[]> {
    return (await this.store.load()).recentFiles;
  }

  async add(path: string): Promise<string[]> {
    const d = await this.store.update((s) => ({
      ...s,
      recentFiles: [path, ...s.recentFiles.filter((p) => p !== path)].slice(0, RecentFiles.MAX),
    }));
    return d.recentFiles;
  }

  async remove(path: string): Promise<string[]> {
    const d = await this.store.update((s) => ({ ...s, recentFiles: s.recentFiles.filter((p) => p !== path) }));
    return d.recentFiles;
  }

  async clear(): Promise<void> {
    await this.store.update((s) => ({ ...s, recentFiles: [] }));
  }
}
