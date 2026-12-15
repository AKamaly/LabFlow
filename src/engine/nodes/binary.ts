// Binary file nodes. Files are addressed by path and byte offset, so there is no handle to close.
import fs from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { DataType } from '../../shared/types/datatype';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { resolvePath } from './handles';

const KINDS = ['u8', 'i8', 'u16', 'i16', 'u32', 'i32', 'f32', 'f64', 'bool', 'string'] as const;
type Kind = (typeof KINDS)[number];
const WIDTH: Record<Exclude<Kind, 'string'>, number> = { u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4, f32: 4, f64: 8, bool: 1 };

const cfgSchema = z.object({
  type: z.enum(KINDS).default('f64'),
  list: z.boolean().default(false),
  endian: z.enum(['little', 'big']).default('little'),
  prefix: z.boolean().default(true),
});
type Cfg = z.infer<typeof cfgSchema>;

function elementType(k: Kind): DataType {
  if (k === 'i32') return { k: 'i32' };
  if (k === 'u32') return { k: 'u32' };
  if (k === 'bool') return { k: 'bool' };
  if (k === 'string') return { k: 'string' };
  return { k: 'f64' };
}
const valueType = (c: Cfg): DataType => (c.list ? { k: 'array', of: elementType(c.type) } : elementType(c.type));

function encodeOne(k: Kind, v: unknown, big: boolean): Buffer {
  if (k === 'string') {
    const s = Buffer.from(String(v), 'utf8');
    const len = Buffer.alloc(4);
    big ? len.writeUInt32BE(s.length) : len.writeUInt32LE(s.length);
    return Buffer.concat([len, s]);
  }
  const b = Buffer.alloc(WIDTH[k]);
  if (k === 'bool') { b[0] = v ? 1 : 0; return b; }
  const n = Number(v);
  if (Number.isNaN(n) && k !== 'f32' && k !== 'f64') throw new Error(`Cannot write NaN as ${k}.`);
  const w = (le: string, be: string) => (big ? (b as any)[be](n) : (b as any)[le](n));
  switch (k) {
    case 'u8': b.writeUInt8(n); break;
    case 'i8': b.writeInt8(n); break;
    case 'u16': w('writeUInt16LE', 'writeUInt16BE'); break;
    case 'i16': w('writeInt16LE', 'writeInt16BE'); break;
    case 'u32': w('writeUInt32LE', 'writeUInt32BE'); break;
    case 'i32': w('writeInt32LE', 'writeInt32BE'); break;
    case 'f32': w('writeFloatLE', 'writeFloatBE'); break;
    case 'f64': w('writeDoubleLE', 'writeDoubleBE'); break;
  }
  return b;
}

function decodeOne(k: Kind, buf: Buffer, at: number, big: boolean): { value: unknown; next: number } {
  const need = (n: number) => {
    if (at + n > buf.length) throw new Error(`The file ends at byte ${buf.length}, but a ${k} at byte ${at} needs ${n} more.`);
  };
  if (k === 'string') {
    need(4);
    const len = big ? buf.readUInt32BE(at) : buf.readUInt32LE(at);
    need(4 + len);
    return { value: buf.toString('utf8', at + 4, at + 4 + len), next: at + 4 + len };
  }
  const w = WIDTH[k];
  need(w);
  let v: number | boolean;
  switch (k) {
    case 'u8': v = buf.readUInt8(at); break;
    case 'i8': v = buf.readInt8(at); break;
    case 'u16': v = big ? buf.readUInt16BE(at) : buf.readUInt16LE(at); break;
    case 'i16': v = big ? buf.readInt16BE(at) : buf.readInt16LE(at); break;
    case 'u32': v = big ? buf.readUInt32BE(at) : buf.readUInt32LE(at); break;
    case 'i32': v = big ? buf.readInt32BE(at) : buf.readInt32LE(at); break;
    case 'f32': v = big ? buf.readFloatBE(at) : buf.readFloatLE(at); break;
    case 'f64': v = big ? buf.readDoubleBE(at) : buf.readDoubleLE(at); break;
    case 'bool': v = buf[at] !== 0; break;
  }
  return { value: v, next: at + w };
}

/** Bytes for a value (or list) under a config. Exported for tests and for other nodes. */
export function encodeBinary(value: unknown, c: Cfg): Buffer {
  const big = c.endian === 'big';
  if (!c.list) return encodeOne(c.type, value, big);
  if (!Array.isArray(value)) throw new Error('Write Binary is set to write a list, but the value is not a list.');
  const parts: Buffer[] = [];
  if (c.prefix) {
    const n = Buffer.alloc(4);
    big ? n.writeUInt32BE(value.length) : n.writeUInt32LE(value.length);
    parts.push(n);
  }
  for (const v of value) parts.push(encodeOne(c.type, v, big));
  return Buffer.concat(parts);
}

const writeNode: NodeDef<Cfg> = {
  kind: 'bin.write', title: 'Write Binary', category: 'Files', aliases: ['write binary', 'binary file', 'write bytes', 'save binary'], glyph: 'bin>',
  inputs: (c): PortDef[] => [
    { id: 'path', label: 'path', type: { k: 'path' } },
    { id: 'value', label: 'value', type: valueType(c) },
    { id: 'offset', label: 'byte offset', type: { k: 'f64' }, optional: true },
  ],
  outputs: [{ id: 'end', label: 'next offset', type: { k: 'f64' } }],
  config: cfgSchema, effects: 'io',
  doc: 'Writes one value, or a list, to a binary file as raw bytes of the chosen type. Without a byte offset the bytes go on the end of the file; with one they overwrite from that position and the file grows if needed. Lists start with a 4-byte count unless the prefix setting is off. The endian setting picks byte order. Strings are written as a 4-byte length and UTF-8 bytes. The next offset output is the position just after the data.',
  evaluate: async (i, ctx, cfg) => {
    const path = resolvePath(ctx, i.path);
    const data = encodeBinary(i.value, cfg);
    await fs.promises.mkdir(dirname(path), { recursive: true });
    let size = 0;
    try { size = (await fs.promises.stat(path)).size; } catch (e: any) { if (e?.code !== 'ENOENT') throw e; }
    let at = size;
    if (i.offset !== undefined && i.offset !== null) {
      at = Number(i.offset);
      if (!Number.isInteger(at) || at < 0) throw new Error('The byte offset must be a whole number of zero or more.');
    }
    const fh = await fs.promises.open(path, size > 0 ? 'r+' : 'w+');
    try { await fh.write(data, 0, data.length, at); } finally { await fh.close(); }
    return { end: at + data.length };
  },
};

const readNode: NodeDef<Cfg> = {
  kind: 'bin.read', title: 'Read Binary', category: 'Files', aliases: ['read binary', 'read bytes', 'load binary'], glyph: '>bin',
  inputs: [
    { id: 'path', label: 'path', type: { k: 'path' } },
    { id: 'offset', label: 'byte offset', type: { k: 'f64' }, optional: true, default: 0 },
    { id: 'count', label: 'count', type: { k: 'f64' }, optional: true },
  ],
  outputs: (c): PortDef[] => [
    { id: 'value', label: 'value', type: valueType(c) },
    { id: 'next', label: 'next offset', type: { k: 'f64' } },
  ],
  config: cfgSchema, effects: 'io',
  doc: 'Reads one value, or a list, from a binary file starting at a byte offset (the start by default). A list with the prefix setting on reads its 4-byte count first. With the prefix off, set the count input, or leave it empty to read to the end of the file. The next offset output is the position just after the data, so reads chain.',
  evaluate: async (i, ctx, cfg) => {
    const path = resolvePath(ctx, i.path);
    let buf: Buffer;
    try {
      buf = await fs.promises.readFile(path);
    } catch (e: any) {
      if (e?.code === 'ENOENT') throw new Error(`There is no file at ${path}.`);
      throw e;
    }
    const big = cfg.endian === 'big';
    let at = Number(i.offset ?? 0);
    if (!Number.isInteger(at) || at < 0 || at > buf.length) throw new Error(`The byte offset ${String(i.offset)} is outside the file (${buf.length} bytes).`);
    if (!cfg.list) {
      const r = decodeOne(cfg.type, buf, at, big);
      return { value: r.value, next: r.next };
    }
    let n: number;
    if (cfg.prefix) {
      if (at + 4 > buf.length) throw new Error(`The file ends at byte ${buf.length}, but the list count at byte ${at} needs 4 bytes.`);
      n = big ? buf.readUInt32BE(at) : buf.readUInt32LE(at);
      at += 4;
    } else if (i.count !== undefined && i.count !== null) {
      n = Number(i.count);
      if (!Number.isInteger(n) || n < 0) throw new Error('The count must be a whole number of zero or more.');
    } else if (cfg.type === 'string') {
      n = Infinity;
    } else {
      n = Math.floor((buf.length - at) / WIDTH[cfg.type]);
    }
    const out: unknown[] = [];
    while (out.length < n && (n !== Infinity || at < buf.length)) {
      const r = decodeOne(cfg.type, buf, at, big);
      out.push(r.value);
      at = r.next;
    }
    return { value: out, next: at };
  },
};

const position: NodeDef = {
  kind: 'bin.position', title: 'File Size', category: 'Files', aliases: ['binary position', 'file size', 'end of file', 'eof', 'file position'], glyph: 'eof',
  inputs: [{ id: 'path', label: 'path', type: { k: 'path' } }],
  outputs: [
    { id: 'size', label: 'size in bytes', type: { k: 'f64' } },
    { id: 'exists', label: 'exists', type: { k: 'bool' } },
  ],
  effects: 'io',
  doc: 'Gives the size of a file in bytes, which is the offset where the next appended write lands. A file that does not exist has size 0 and exists false. Compare a read\'s next offset with this size to find the end of the file.',
  evaluate: async (i, ctx) => {
    try {
      return { size: (await fs.promises.stat(resolvePath(ctx, i.path))).size, exists: true };
    } catch (e: any) {
      if (e?.code === 'ENOENT') return { size: 0, exists: false };
      throw e;
    }
  },
};

export function registerBinary(reg: NodeRegistry): void {
  for (const d of [writeNode, readNode, position]) reg.register(d);
}
