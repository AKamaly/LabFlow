// A small zip reader and writer for packed libraries (stored or deflated entries, no zip64, no encryption).
// Node's zlib does the compression and the CRC. Reading refuses unsafe names and oversized contents.
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { PackLibError } from './errors';

export interface ZipEntry { name: string; data: Uint8Array }

const MAX_ENTRIES = 10_000;
const MAX_TOTAL = 256 * 1024 * 1024;

const NOT_A_LIBRARY = 'This file is not a LabFlow packed library (it is not a readable zip).';

export function writeZip(entries: ZipEntry[]): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const raw = Buffer.from(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    const deflated = deflateRawSync(raw);
    const useDeflate = deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const crc = crc32(raw) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);          // names are UTF-8
    local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(useDeflate ? 8 : 0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

function safeName(name: string): boolean {
  return !!name && !name.startsWith('/') && !name.includes('\\') && !name.split('/').some((p) => p === '..' || p === '.');
}

export function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new PackLibError(NOT_A_LIBRARY);
  const count = b.readUInt16LE(eocd + 10);
  const cdSize = b.readUInt32LE(eocd + 12);
  let p = b.readUInt32LE(eocd + 16);
  if (count > MAX_ENTRIES || p + cdSize > b.length) throw new PackLibError(NOT_A_LIBRARY);
  const out = new Map<string, Uint8Array>();
  let total = 0;
  for (let k = 0; k < count; k++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) throw new PackLibError(NOT_A_LIBRARY);
    const method = b.readUInt16LE(p + 10);
    const crc = b.readUInt32LE(p + 16);
    const csize = b.readUInt32LE(p + 20);
    const usize = b.readUInt32LE(p + 24);
    const nlen = b.readUInt16LE(p + 28);
    const xlen = b.readUInt16LE(p + 30);
    const clen = b.readUInt16LE(p + 32);
    const lho = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/')) continue;
    if (!safeName(name)) throw new PackLibError(`This packed library has an unsafe file name inside (${name}).`);
    total += usize;
    if (total > MAX_TOTAL) throw new PackLibError('This packed library is too large to open.');
    if (lho + 30 > b.length || b.readUInt32LE(lho) !== 0x04034b50) throw new PackLibError(NOT_A_LIBRARY);
    const start = lho + 30 + b.readUInt16LE(lho + 26) + b.readUInt16LE(lho + 28);
    const body = b.subarray(start, start + csize);
    let data: Buffer;
    try {
      if (method === 0) data = Buffer.from(body);
      else if (method === 8) data = inflateRawSync(body, { maxOutputLength: usize + 1 });
      else throw new Error('method');
    } catch {
      throw new PackLibError(`This packed library is damaged (${name} cannot be read).`);
    }
    if (data.length !== usize || (crc32(data) >>> 0) !== crc) throw new PackLibError(`This packed library is damaged (${name} fails its check).`);
    out.set(name, new Uint8Array(data));
  }
  return out;
}
