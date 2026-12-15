// File I/O for program and project files.
import fs from 'node:fs';

export async function readText(path: string): Promise<string> {
  return fs.promises.readFile(path, 'utf8');
}

let tmpSeq = 0;

const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);

/**
 * fs.rename that rides out Windows locks. There a rename over a file that another process holds open
 * without delete sharing (an antivirus scan, the search indexer, a sync client, an editor) fails with EPERM, EACCES
 * or EBUSY for a moment. Windows retries those a few times; other systems never see them for this, so they do not.
 */
export async function renameRetry(from: string, to: string, o: { platform?: NodeJS.Platform; tries?: number; delayMs?: number;
  rename?: (a: string, b: string) => Promise<void> } = {}): Promise<void> {
  const rename = o.rename ?? fs.promises.rename;
  const tries = (o.platform ?? process.platform) === 'win32' ? (o.tries ?? 10) : 1;
  for (let i = 1; ; i++) {
    try {
      await rename(from, to);
      return;
    } catch (e) {
      if (i >= tries || !BUSY.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
      await new Promise((r) => setTimeout(r, (o.delayMs ?? 50) * i));
    }
  }
}

/**
 * Writes `text` (or bytes) to `path` so that a crash or a failed write never leaves a half-written file:
 * writes `path.tmp-<pid>-<n>`, fsyncs it, copies the old file to `path.bak`, then renames over `path`.
 * The temp name is unique per write, so two writes to one path at once never share a temp file.
 */
export async function writeAtomic(path: string, text: string | Uint8Array): Promise<void> {
  const tmp = `${path}.tmp-${process.pid}-${++tmpSeq}`;
  try {
    await fs.promises.writeFile(tmp, text);
    const fh = await fs.promises.open(tmp, 'r+');
    try {
      await fh.sync();
    } finally {
      await fh.close();
    }
    try {
      await fs.promises.copyFile(path, `${path}.bak`);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    await renameRetry(tmp, path);
  } catch (e) {
    await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}
