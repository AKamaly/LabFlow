// Type descriptors to LabFlow data types. The descriptor block, its framing and its type codes come from
// the format profile (format.ts), which ships empty until licensed fixtures exist. This file holds the machinery:
// references between descriptors, cycle and range checks, and the rule that anything unknown or damaged reads as
// void with a warning, never as a crash and never as a guessed type.
//
// LabVIEW is a trademark of National Instruments.
import type { DataType } from '../shared/types/datatype';
import { Cursor, InteropError } from './bytes';
import { PENDING_NOTE, activeProfile, type InteropProfile } from './format';
import { sectionOf, type RsrcFile } from './rsrc';

export interface ReadTypeDescriptorsOptions { profile?: InteropProfile; warnings?: string[] }

const VOID: DataType = { k: 'void' };

/**
 * LabFlow mapping rule (ours, not a format fact): a record of exactly status (true/false), code (integer) and
 * source (text), in that order, is LabFlow's error value.
 */
function normalize(t: DataType): DataType {
  if (t.k !== 'record' || t.fields.length !== 3) return t;
  const [s, c, src] = t.fields;
  const ok = s.name === 'status' && s.type.k === 'bool' && c.name === 'code' && c.type.k === 'i32' && src.name === 'source' && src.type.k === 'string';
  return ok ? { k: 'error' } : t;
}

export function readTypeDescriptors(f: RsrcFile, opts: ReadTypeDescriptorsOptions = {}): DataType[] {
  const warn = (m: string) => opts.warnings?.push(m);
  const fmt = (opts.profile ?? activeProfile()).typeDescriptors;
  if (!fmt) {
    warn(`Type descriptors are not decoded yet: ${PENDING_NOTE}.`);
    return [];
  }
  const section = sectionOf(f, fmt.block, fmt.sectionId);
  if (!section) {
    warn(`The file has no type descriptor block (${fmt.block}).`);
    return [];
  }
  let raw;
  try {
    raw = fmt.split(section.data);
  } catch (e) {
    warn(`The type descriptor list could not be read: ${(e as Error).message}`);
    return [];
  }

  const memo = new Map<number, DataType>();
  const visiting: number[] = [];

  const decode = (index: number): DataType => {
    const hit = memo.get(index);
    if (hit) return hit;
    const td = raw[index];
    const codec = fmt.codes[td.code];
    let t: DataType = VOID;
    if (!codec) {
      warn(`Type descriptor ${index} has unknown code 0x${td.code.toString(16)}; it reads as nothing.`);
    } else {
      visiting.push(index);
      try {
        t = normalize(codec.decode(td.payload, {
          ref: (other) => {
            if (!Number.isInteger(other) || other < 0 || other >= raw.length) {
              warn(`Type descriptor ${index} refers to descriptor ${other}, which does not exist; it reads as nothing.`);
              return VOID;
            }
            if (visiting.includes(other)) {
              warn(`Type descriptor ${index} refers to itself through descriptor ${other}; it reads as nothing.`);
              return VOID;
            }
            return decode(other);
          },
          warn,
          cursor: (payload) => new Cursor(payload, `type descriptor ${index}`),
        }));
      } catch (e) {
        if (!(e instanceof InteropError)) throw e;
        warn(`Type descriptor ${index} could not be read (${codec.name}): ${e.message}`);
        t = VOID;
      } finally {
        visiting.pop();
      }
    }
    memo.set(index, t);
    return t;
  };

  return raw.map((_, i) => decode(i));
}
