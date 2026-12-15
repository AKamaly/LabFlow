// The renderer names the file for typedef:apply, class:save, class:newMethod and control:save.
// A compromised or confused renderer could otherwise overwrite any file the user can write (a shell profile, a
// LaunchAgent). Main writes such a path only when it has the right extension and is one of:
//   - inside the open project's folder,
//   - inside the folder of a program open in LabFlow (a type or class referenced beside it),
//   - a path the user picked in a native Open or Save dialog this session (granted).
// No Electron import here, so it unit-tests directly.
import { dirname, isAbsolute, relative, resolve } from 'node:path';

export interface WriteGuard {
  /** Records a path the user picked in a native dialog. */
  grant(path: string): void;
  /** Throws unless `path` may be written as a `ext` file. Returns the resolved path. */
  check(path: string, ext: string): string;
}

export const WRITE_REFUSED = (name: string) =>
  `LabFlow did not write ${name}: it is outside the project and the folders of open programs. Use Save As to pick the place.`;

const inside = (dir: string, p: string) => {
  const r = relative(dir, p);
  return r === '' || (!!r && !r.startsWith('..') && !isAbsolute(r));
};

export function makeWriteGuard(o: { projectPath(): string | null; openPaths(): (string | null | undefined)[] }): WriteGuard {
  const granted = new Set<string>();
  return {
    grant(path) {
      if (isAbsolute(path)) granted.add(resolve(path));
    },
    check(path, ext) {
      const p = String(path);
      const name = p.split(/[\\/]/).pop() || p;
      if (!isAbsolute(p)) throw new Error(WRITE_REFUSED(name));
      const abs = resolve(p);
      if (!abs.toLowerCase().endsWith(ext.toLowerCase())) throw new Error(`${name} is not a ${ext} file.`);
      if (granted.has(abs)) return abs;
      const roots = [o.projectPath(), ...o.openPaths()].filter((x): x is string => !!x && isAbsolute(x)).map((x) => dirname(resolve(x)));
      if (roots.some((d) => inside(d, abs))) return abs;
      throw new Error(WRITE_REFUSED(name));
    },
  };
}
