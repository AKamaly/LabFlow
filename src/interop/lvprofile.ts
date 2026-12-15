// The format profile for real files, filled from the public set (docs/interop/FORMAT-NOTES.md). Install it with
// setActiveProfile(LV_PROFILE), or pass it to the readers. The empty profile stays the default for tests.
//
// LabVIEW is a trademark of National Instruments.
import { createHash } from 'node:crypto';
import { decodeMacRoman } from './bytes';
import type { InteropProfile, ProtectionVerdict } from './format';
import { decodeLvVi } from './lvdecode';
import { lvHeapCodecs } from './lvheap';
import { sectionOf, type NameContext, type RsrcFile } from './rsrc';

/** Section names: Pascal strings at (u32 at info + 48, relative to the info area) + name offset. */
export const lvNameResolver = (ctx: NameContext): string | undefined => {
  const namesBase = ctx.info.u32(48);
  const at = namesBase + ctx.nameOffset;
  if (at >= ctx.info.length) return undefined;
  const len = ctx.info.u8At(at);
  if (at + 1 + len > ctx.info.length) return undefined;
  return decodeMacRoman(ctx.info.slice(at + 1, len));
};

const bcd = (b: number): number => (b >> 4) * 10 + (b & 15);

/** The version block: BCD major, then minor and fix as nibbles, then a stage byte (0x80 release). */
export function lvVersionOf(f: RsrcFile): string | undefined {
  const s = sectionOf(f, 'vers');
  if (!s || s.data.length < 4) return undefined;
  const major = bcd(s.data[0]);
  const minor = s.data[1] >> 4;
  const fix = s.data[1] & 15;
  return `${major}.${minor}${fix ? `.${fix}` : ''}`;
}

const EMPTY_MD5 = createHash('md5').update('').digest();

/**
 * Password protection: the password block's first 16 bytes hold a digest of the password. The digest of the empty
 * password means no password. Detection only compares that digest with the empty one; nothing is opened or bypassed.
 */
export function lvProtection(f: RsrcFile): ProtectionVerdict {
  const s = sectionOf(f, 'BDPW');
  if (!s || s.data.length < 16) return { status: 'unknown' };
  const same = EMPTY_MD5.every((b, i) => s.data[i] === b);
  return same ? { status: 'unprotected' } : { status: 'protected', flag: 'password digest is not the empty password' };
}

export const LV_PROFILE: InteropProfile = {
  id: 'lv-public-2026-12',
  fileKinds: { LVIN: 'vi', LVCC: 'ctl', LVAR: 'llb', LVIT: 'vi', LVCT: 'ctl' },
  lvVersion: lvVersionOf,
  protection: lvProtection,
  diagramRemoved: (f) => !f.blocks.some((b) => b.type === 'BDHb' || b.type === 'BDHc'),
  heap: lvHeapCodecs(),
  heapBlocks: { panel: 'FPHb', diagram: 'BDHb' },
  resolveName: lvNameResolver,
  decodeVi: (f, ctx) => decodeLvVi(f, ctx),
};
