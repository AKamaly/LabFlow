// Opening programs and projects the system hands to LabFlow. No Electron import, so it unit-tests.
//
// Windows and Linux start the app with the file on the command line (the installer's .lfp/.lfproj association
// runs `LabFlow.exe "C:\...\a.lfp"`); a second launch while LabFlow runs reaches the first through second-instance
// with its argv and working folder. macOS sends open-file events instead, which can come before the app is ready.
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

const DOC = /\.(lfp|lfproj)$/i;

/** The arguments that name an existing program or project file, made absolute against `cwd`. */
export function docPathsFromArgv(argv: string[], o: { cwd?: string; isFile?: (p: string) => boolean; platform?: NodeJS.Platform } = {}): string[] {
  const p = (o.platform ?? process.platform) === 'win32' ? path.win32 : path.posix;
  const isFile = o.isFile ?? ((f: string) => existsSync(f) && statSync(f).isFile());
  const out: string[] = [];
  // argv[0] is the executable. Flags (Electron's and Chromium's) start with '-'.
  for (const a of argv.slice(1)) {
    if (!a || a.startsWith('-') || !DOC.test(a)) continue;
    const abs = p.isAbsolute(a) ? p.normalize(a) : p.resolve(o.cwd ?? process.cwd(), a);
    if (isFile(abs) && !out.includes(abs)) out.push(abs);
  }
  return out;
}

export interface DocOpener {
  openProgram(p: string): Promise<{ ok: boolean; error?: string }>;
  openProject(p: string): Promise<{ ok: boolean; error?: string }>;
  onError?(p: string, error: string): void;
}

/** Opens each path: a project as the project, a program in a tab. Failures go to onError, one per file. */
export async function openDocs(paths: string[], d: DocOpener): Promise<void> {
  for (const p of paths) {
    const r = /\.lfproj$/i.test(p) ? await d.openProject(p) : await d.openProgram(p);
    if (!r.ok) d.onError?.(p, r.error ?? '');
  }
}

/**
 * Holds paths that arrive before the window can take them (macOS open-file before ready, a file on the first
 * command line) and hands them over once `ready` is called; after that each path goes straight through.
 */
export function docQueue(open: (paths: string[]) => void): { add(paths: string[]): void; ready(): void } {
  let pending: string[] | null = [];
  return {
    add(paths) {
      if (!paths.length) return;
      if (pending) pending.push(...paths);
      else open(paths);
    },
    ready() {
      const now = pending ?? [];
      pending = null;
      if (now.length) open(now);
    },
  };
}
