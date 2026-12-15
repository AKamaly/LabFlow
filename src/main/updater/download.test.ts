import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { downloadVerified, sha512OfFile, verifySha512, type FetchLike } from './download';

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(join(os.tmpdir(), 'lf-upd-dl-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const b64 = (b: Buffer) => createHash('sha512').update(b).digest('base64');
const serve = (bytes: Buffer, status = 200): FetchLike => async () => {
  const r = new Response(status === 200 ? new Uint8Array(bytes) : 'nope', { status, headers: { 'content-length': String(bytes.length) } });
  return r as unknown as Awaited<ReturnType<FetchLike>>;
};

describe('update download and sha512 check', () => {
  const payload = Buffer.from('LabFlow update payload '.repeat(5000));

  it('hashes a file as electron-builder does (sha512, base64)', async () => {
    const f = join(tmp(), 'a.zip');
    fs.writeFileSync(f, payload);
    expect(await sha512OfFile(f)).toBe(b64(payload));
    expect(await verifySha512(f, b64(payload))).toBe(true);
    expect(await verifySha512(f, b64(Buffer.from('other')))).toBe(false);
  });

  it('downloads, reports progress, and keeps a file whose checksum and size match', async () => {
    const dest = join(tmp(), 'u.zip');
    const seen: number[] = [];
    await downloadVerified({ fetch: serve(payload), url: 'https://x/u.zip', dest, size: payload.length, sha512: b64(payload), onProgress: (f) => seen.push(f) });
    expect(fs.readFileSync(dest).equals(payload)).toBe(true);
    expect(seen.at(-1)).toBe(1);
  });

  it('deletes the file and throws on a checksum or size mismatch, and on an HTTP error', async () => {
    const dest = join(tmp(), 'u.zip');
    await expect(downloadVerified({ fetch: serve(payload), url: 'https://x/u.zip', dest, sha512: b64(Buffer.from('else')) })).rejects.toThrow(/checksum/);
    expect(fs.existsSync(dest)).toBe(false);
    await expect(downloadVerified({ fetch: serve(payload), url: 'https://x/u.zip', dest, size: payload.length + 1, sha512: b64(payload) })).rejects.toThrow(/size/);
    expect(fs.existsSync(dest)).toBe(false);
    await expect(downloadVerified({ fetch: serve(payload, 404), url: 'https://x/u.zip', dest, sha512: b64(payload) })).rejects.toThrow(/HTTP 404/);
  });
});
