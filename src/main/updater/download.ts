// Downloads a release file to disk while hashing it, and checks it against the sha512 in the update feed
// (base64, as electron-builder writes it). The builds are not code-signed, so this checksum is what proves the file
// is the one the release lists; the release itself is trusted because it comes from the project's GitHub repo.
import { createHash } from 'node:crypto';
import fs from 'node:fs';

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean; status: number; headers: { get(name: string): string | null };
  body: ReadableStream<Uint8Array> | null; text(): Promise<string>;
}>;

export async function sha512OfFile(file: string): Promise<string> {
  const hash = createHash('sha512');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('base64');
}

/** True when the file's sha512 (base64) is `expected`. */
export async function verifySha512(file: string, expected: string): Promise<boolean> {
  return (await sha512OfFile(file)) === expected.trim();
}

export interface DownloadOptions {
  fetch: FetchLike;
  url: string;
  dest: string;
  /** The size the feed gives; also the total for progress when the server sends no Content-Length. */
  size?: number;
  sha512: string;
  onProgress?(fraction: number): void;
  signal?: AbortSignal;
}

/** Downloads `url` to `dest`. Throws, and deletes the file, when the size or the checksum is wrong. */
export async function downloadVerified(o: DownloadOptions): Promise<void> {
  const res = await o.fetch(o.url, o.signal ? { signal: o.signal } : undefined);
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const total = o.size || Number(res.headers.get('content-length')) || 0;
  const hash = createHash('sha512');
  const out = fs.createWriteStream(o.dest);
  let got = 0;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      got += value.byteLength;
      if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()));
      if (total) o.onProgress?.(Math.min(1, got / total));
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
    if (o.size && got !== o.size) throw new Error(`size ${got} bytes, expected ${o.size}`);
    if (hash.digest('base64') !== o.sha512.trim()) throw new Error('checksum mismatch');
  } catch (e) {
    out.destroy();
    await fs.promises.rm(o.dest, { force: true });
    throw e;
  }
}
