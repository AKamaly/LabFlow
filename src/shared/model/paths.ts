// The one path joiner for programs, typedefs and the engine (Minor 10: exec.ts resolvePath and typedef.ts joinPath
// were two copies that disagreed on relative folders). No node:path: this runs in the renderer and the engine too.
//
// Paths inside saved files (a sub node's path, a project's program list) always use '/'. Absolute paths are what
// the system gives: '/Users/me/a.lfp' on the Mac and Linux, 'C:\Users\me\a.lfp' (or 'C:/Users/me/a.lfp', or
// '\\server\share\a.lfp') on Windows. A Windows absolute path is recognised on every platform, its separators are
// both '\' and '/', and a result keeps the separator its root used, so it matches what node:path gives main.

/** The root of a Windows absolute path ('C:\', 'C:/', '\\server\share\'), or '' for any other path. */
export function winRoot(p: string): string {
  const drive = /^[A-Za-z]:[\\/]/.exec(p);
  if (drive) return drive[0];
  const unc = /^\\\\[^\\/]+[\\/][^\\/]+(?:[\\/]|$)/.exec(p);
  return unc ? unc[0] : '';
}

/** True for a Windows absolute path (drive letter or UNC). */
export function isWinAbsPath(p: string): boolean {
  return winRoot(p) !== '';
}

/** True for an absolute path on any platform: '/x', 'C:\x', 'C:/x', '\\server\share\x'. */
export function isAbsPath(p: string): boolean {
  return p.startsWith('/') || isWinAbsPath(p);
}

/** Index of the last separator: '/' always, and '\' too in a Windows absolute path. -1 when there is none. */
export function lastSepIndex(p: string): number {
  return isWinAbsPath(p) ? Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) : p.lastIndexOf('/');
}

/** The last part of a path ('C:\a\b.lfp' and '/a/b.lfp' both give 'b.lfp'). */
export function baseName(p: string): string {
  return p.slice(lastSepIndex(p) + 1);
}

/**
 * The folder holding `p`, or '' when `p` has no folder part. A file at a root keeps the root
 * ('/a.lfp' -> '/', 'C:\a.lfp' -> 'C:\').
 */
export function parentDir(p: string): string {
  const root = winRoot(p) || (p.startsWith('/') ? '/' : '');
  const i = lastSepIndex(p);
  if (i < 0) return '';
  if (i < root.length) return root;
  return p.slice(0, i);
}

/**
 * `rel` against folder `dir`, with `.` and `..` folded. An absolute `rel` wins. An absolute result never climbs
 * above its root; a relative result keeps its leading '..'. An empty `dir` means "relative to nothing": `rel` is only
 * folded. A Windows result uses the separator of its root ('C:\' gives '\', 'C:/' gives '/').
 */
export function resolvePath(dir: string, rel: string): string {
  const joined = isAbsPath(rel) || dir === '' ? rel : `${dir}/${rel}`;
  const root = winRoot(joined);
  if (root) {
    const sep = root.charAt(2) === '/' && !root.startsWith('\\\\') ? '/' : '\\';
    const out: string[] = [];
    for (const part of joined.slice(root.length).split(/[\\/]/)) {
      if (part === '' || part === '.') continue;
      if (part === '..') out.pop();
      else out.push(part);
    }
    const r = root.replace(/[\\/]/g, sep);
    return (r.endsWith(sep) ? r : r + sep) + out.join(sep);
  }
  const abs = joined.startsWith('/');
  const out: string[] = [];
  for (const part of joined.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop();
      else if (!abs) out.push('..');
      continue;
    }
    out.push(part);
  }
  return (abs ? '/' : '') + out.join('/');
}

/** The parts of an absolute path below its root, folded. */
function partsOf(p: string): { root: string; parts: string[] } {
  const r = winRoot(p);
  if (!r) return { root: '/', parts: resolvePath('', p).split('/').filter(Boolean) };
  return { root: r.replace(/[\\/]/g, '\\').toLowerCase(), parts: resolvePath('', p).slice(r.length).split(/[\\/]/).filter(Boolean) };
}

/**
 * The path from the folder `fromDir` to `to`, with '/' separators and no leading './' (the form saved in files).
 * Two Windows paths on different drives have no relative path, so `to` comes back as it is.
 */
export function relativePath(fromDir: string, to: string): string {
  const a = partsOf(fromDir);
  const b = partsOf(to);
  if (a.root !== b.root) return to;
  let i = 0;
  while (i < a.parts.length && i < b.parts.length - 1 && a.parts[i] === b.parts[i]) i++;
  return [...a.parts.slice(i).map(() => '..'), ...b.parts.slice(i)].join('/');
}
