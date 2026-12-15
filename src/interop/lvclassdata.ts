// Class private data from a .lvclass file (format notes: docs/interop/FORMAT-NOTES.md, section 5).
// The class XML carries its private data control as a binary property (Type="Bin") in a text encoding of six bits
// per character. Decoded, it is a small header and then a whole resource file: the private data control. Only that
// control's type list (VCTP) is read here, to give a class wire a data type; its panel and diagram are not read.
//
// LabVIEW is a trademark of National Instruments.
import type { DataType } from '../shared/types/datatype';
import { InteropError } from './bytes';
import { bare, lvDataType, readLvTypes } from './lvtypes';
import { readRsrc } from './rsrc';

/** The name of the class property that holds the private data control (observed in 52 of 53 class files). */
const PRIVATE_DATA_PROPERTY = 'NI.LVClass.FlattenedPrivateDataCTL';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (m, e: string) => {
    if (e.startsWith('#x')) return String.fromCharCode(parseInt(e.slice(2), 16));
    if (e.startsWith('#')) return String.fromCharCode(parseInt(e.slice(1), 10));
    return ENTITIES[e] ?? m;
  });
}

/**
 * Decodes the six-bit text of a binary property: each character from '!' (0) to '`' (63) is six bits, most
 * significant bit first; trailing bits that do not fill a byte are dropped.
 */
export function decodeBinText(text: string): Uint8Array {
  const out: number[] = [];
  let bits = 0;
  let n = 0;
  for (const ch of text) {
    const v = ch.charCodeAt(0) - 0x21;
    if (v < 0 || v > 63) {
      if (/\s/.test(ch)) continue;
      throw new InteropError(`The binary property holds a character outside its alphabet (code ${ch.charCodeAt(0)}).`);
    }
    bits = ((bits << 6) | v) & 0xffffff;
    n += 6;
    if (n >= 8) {
      n -= 8;
      out.push((bits >> n) & 0xff);
    }
  }
  return new Uint8Array(out);
}

const RSRC_MAGIC = [0x52, 0x53, 0x52, 0x43, 0x0d, 0x0a];

/** The private data control of a class file, as resource file bytes, or undefined when the class has none. */
export function privateDataControl(xml: string): Uint8Array | undefined {
  const at = xml.indexOf(`"${PRIVATE_DATA_PROPERTY}"`);
  if (at < 0) return undefined;
  const open = xml.indexOf('>', at);
  const close = xml.indexOf('<', open);
  if (open < 0 || close < 0) return undefined;
  const bytes = decodeBinText(unescapeXml(xml.slice(open + 1, close)));
  // A short header comes first; the resource file starts at its magic.
  for (let i = 0; i + RSRC_MAGIC.length <= Math.min(bytes.length, 256); i++) {
    if (RSRC_MAGIC.every((b, k) => bytes[i + k] === b)) return bytes.subarray(i);
  }
  return undefined;
}

/**
 * The data type of a class's private data: the top-level typedef of its private data control that is named
 * `<Class>.lvclass`, `<Class>.ctl` and holds a cluster (other typedefs of the class can come first). `className` is
 * the class file name. `classType` resolves classes nested inside it.
 */
export function classPrivateType(xml: string, className: string, classType?: (names: string[]) => DataType | undefined): DataType | undefined {
  const ctl = privateDataControl(xml);
  if (!ctl) return undefined;
  const types = readLvTypes(readRsrc(ctl));
  if (!types) return undefined;
  types.classType = classType;
  const cls = className.toLowerCase();
  const control = cls.replace(/\.lvclass$/, '.ctl');
  for (const di of types.top) {
    const d = types.descs[di];
    const names = (d?.names ?? []).map((n) => n.toLowerCase());
    if (d?.code === 0xf1 && bare(d)?.code === 0x50 && names[names.length - 1] === control && names[names.length - 2] === cls) {
      return lvDataType(types, d);
    }
  }
  return undefined;
}

/** The class file name a class refnum names: its last part ending in .lvclass, lower case. */
export function classKey(names: string[]): string | undefined {
  const n = [...names].reverse().find((x) => /\.lvclass$/i.test(x));
  return n?.toLowerCase();
}

/**
 * A resolver for class types over a set of class files (name to XML text). Each class is read once; a class that
 * holds itself, directly or through others, reads as void at the point it repeats.
 */
export function classResolver(files: Map<string, string>): (names: string[]) => DataType | undefined {
  const cache = new Map<string, DataType | undefined>();
  const busy = new Set<string>();
  const byName = new Map<string, string>();
  for (const [name, xml] of files) byName.set(name.split('/').pop()!.toLowerCase(), xml);
  const resolve = (names: string[]): DataType | undefined => {
    const key = classKey(names);
    if (!key) return undefined;
    if (cache.has(key)) return cache.get(key);
    const xml = byName.get(key);
    if (!xml || busy.has(key)) return undefined;
    busy.add(key);
    let t: DataType | undefined;
    try {
      t = classPrivateType(xml, key, resolve);
    } catch {
      t = undefined;
    }
    busy.delete(key);
    cache.set(key, t);
    return t;
  };
  return resolve;
}
