// VI package import: a .vip or .ogp is read as a zip. Its licence file must exist; it is shown to the user
// before import (readPackageLicence) and saved as LICENSES/<package>.txt. A package with no licence file is refused.
// Libraries and classes inside are imported first, then the loose VIs and typedefs they do not cover.
// The zip reader follows the public zip format (central directory, stored and deflated entries).
//
// LabVIEW is a trademark of National Instruments.
import { inflateRawSync } from 'node:zlib';
import { posix } from 'node:path';
import { readLvclass } from './lvclass';
import { readLvlib } from './lvlib';
import type { Collector, SourceFs } from './plan';

export const NO_LICENCE_MESSAGE = 'This package has no licence file. LabFlow imports only packages whose licence you can show.';
const MAX_ENTRY = 256 * 1024 * 1024;
/** Final review I5: the whole package, unpacked, and the files in it. */
export const MAX_ZIP_TOTAL = 1024 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 20_000;

export class ZipError extends Error {}

/** Every file in a zip, by its name with '/' separators. Folders are skipped. */
export function readZip(bytes: Uint8Array, limits: { total?: number; entries?: number } = {}): Map<string, Uint8Array> {
  const totalCap = limits.total ?? MAX_ZIP_TOTAL;
  const entryCap = limits.entries ?? MAX_ZIP_ENTRIES;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => {
    if (o + 2 > bytes.length) throw new ZipError('The package is damaged: it ends early.');
    return dv.getUint16(o, true);
  };
  const u32 = (o: number) => {
    if (o + 4 > bytes.length) throw new ZipError('The package is damaged: it ends early.');
    return dv.getUint32(o, true);
  };
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (u32(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('This file is not a package (no zip directory was found).');
  const count = u16(eocd + 10);
  if (count > entryCap) throw new ZipError(`The package holds ${count} files; LabFlow imports at most ${entryCap}.`);
  let p = u32(eocd + 16);
  const out = new Map<string, Uint8Array>();
  // Final review I5: the declared sizes must fit one budget before anything is unpacked, and no two entries may share
  // or overlap their stored bytes (many entries over one deflate stream is a zip bomb).
  type Entry = { name: string; method: number; csize: number; usize: number; local: number; start: number };
  const entries: Entry[] = [];
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (u32(p) !== 0x02014b50) throw new ZipError('The package is damaged: a directory entry is wrong.');
    const method = u16(p + 10);
    const csize = u32(p + 20);
    const usize = u32(p + 24);
    const nameLen = u16(p + 28);
    const extraLen = u16(p + 30);
    const commentLen = u16(p + 32);
    const local = u32(p + 42);
    if (p + 46 + nameLen > bytes.length) throw new ZipError('The package is damaged: it ends early.');
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/');
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    if (name.split('/').includes('..') || name.startsWith('/')) throw new ZipError(`The package holds an unsafe path: ${name}`);
    if (u32(local) !== 0x04034b50) throw new ZipError(`The package is damaged at ${name}.`);
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    if (start + csize > bytes.length) throw new ZipError(`The package is damaged at ${name}: it ends early.`);
    if (usize > MAX_ENTRY) throw new ZipError(`${name} is too large to import.`);
    if (method === 0 && usize !== csize) throw new ZipError(`The package is damaged at ${name}: its sizes disagree.`);
    total += usize;
    if (total > totalCap) throw new ZipError('The package unpacks to more than LabFlow imports at once. It may be damaged or built to fill memory.');
    entries.push({ name, method, csize, usize, local, start });
  }
  const byOffset = [...entries].sort((a, b) => a.local - b.local);
  for (let i = 1; i < byOffset.length; i++) {
    const prev = byOffset[i - 1];
    if (byOffset[i].local < prev.start + prev.csize) throw new ZipError(`The package is damaged: ${byOffset[i].name} overlaps ${prev.name}.`);
  }
  for (const { name, method, usize, start, csize } of entries) {
    const raw = bytes.subarray(start, start + csize);
    let data: Uint8Array;
    if (method === 0) data = raw.slice();
    else if (method === 8) {
      try {
        // The declared size is the cap, so the budget above holds whatever the stream says.
        data = new Uint8Array(inflateRawSync(raw, { maxOutputLength: Math.max(1, usize) }));
      } catch (e) {
        throw new ZipError(`${name} could not be decompressed: ${(e as Error).message}`);
      }
      if (data.length !== usize) throw new ZipError(`The package is damaged at ${name}: it unpacks to a size it does not declare.`);
    } else throw new ZipError(`${name} uses a compression LabFlow does not read (method ${method}).`);
    out.set(name, data);
  }
  return out;
}

const LICENCE_RE = /(^|\/)(licen[cs]e|copying)([._-][^/]*)?$/i;

/** The package's licence file: the shallowest licence, licence.txt or copying file. */
export function findLicence(files: Map<string, Uint8Array>): { path: string; text: string } | undefined {
  const hits = [...files.keys()].filter((n) => LICENCE_RE.test(n)).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  if (!hits.length) return undefined;
  return { path: hits[0], text: new TextDecoder().decode(files.get(hits[0])!) };
}

/** The licence text to show before import. Throws NO_LICENCE_MESSAGE when there is none. */
export function readPackageLicence(bytes: Uint8Array): string {
  const lic = findLicence(readZip(bytes));
  if (!lic) throw new Error(NO_LICENCE_MESSAGE);
  return lic.text;
}

export function zipFs(files: Map<string, Uint8Array>): SourceFs {
  const lower = new Map([...files].map(([k, v]) => [k.toLowerCase(), v]));
  return { read: async (p) => lower.get(posix.normalize(p).replace(/^\.\//, '').toLowerCase()) };
}

/** Imports everything in the package into `c` (whose fs must be zipFs of the same files). */
export async function readPackage(c: Collector, files: Map<string, Uint8Array>, packageName: string): Promise<void> {
  const lic = findLicence(files);
  if (!lic) throw new Error(NO_LICENCE_MESSAGE);
  c.licences.push({ name: packageName, text: lic.text });
  const names = [...files.keys()].sort();
  for (const n of names.filter((x) => /\.lvlib$/i.test(x))) await readLvlib(c, n, '');
  for (const n of names.filter((x) => /\.lvclass$/i.test(x))) await readLvclass(c, n, '');
  for (const n of names.filter((x) => /\.ctl$/i.test(x))) await c.addCtl(n, '');
  for (const n of names.filter((x) => /\.(vi|vim)$/i.test(x))) await c.addVi(n, '');
}
