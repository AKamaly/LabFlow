// Links subVI calls read from real files to the VIs they call. A call's terminals are read by connector slot
// (docs/interop/FORMAT-NOTES.md 3.6); the translator wants, per direction, the ordinal in the callee's connector
// order. With the callee decoded, each slot becomes (direction, ordinal) and the wires to that call follow.
//
// LabVIEW is a trademark of National Instruments.
import type { DecodedDiagram, DecodedSubVi, DecodedVi } from './decoded';
import type { RsrcFile } from './rsrc';
import { sectionOf } from './rsrc';
import { programName } from './translate';

/**
 * Relative link paths of the files a VI's diagram calls, from its LIbd section (FORMAT-NOTES.md 3.9): each `PTH0`
 * record holds a u32 length, a u16 kind (1 = relative to the calling file), a u16 count and that many Pascal
 * components, where an empty component goes up one level (the first one leaves the calling file itself). Kind 0 is
 * absolute; one whose first component is a symbolic root in angle brackets (such as `<instrlib>`) is kept too. Gives
 * the components by the lower case file name; a name linked twice with different paths is left out.
 */
export function linkPaths(f: RsrcFile, sections: string[] = ['LIbd'], names: RegExp = /\.(vi|vim|vit|ctl)$/): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const twice = new Set<string>();
  for (const id of sections) {
    const s = sectionOf(f, id);
    if (s) readPaths(s.data, names, out, twice);
  }
  for (const n of twice) out.delete(n);
  return out;
}

/**
 * Class files a VI links to, from its link sections (LIvi: the owning library or class, LIfp: the panel, LIbd: the
 * diagram), in the same PTH0 records: lower case class file name to path components.
 */
export function classLinks(f: RsrcFile): Map<string, string[]> {
  return linkPaths(f, ['LIvi', 'LIfp', 'LIbd'], /\.lvclass$/);
}

function readPaths(b: Uint8Array, names: RegExp, out: Map<string, string[]>, twice: Set<string>): void {
  for (let i = 0; i + 12 <= b.length; i++) {
    if (b[i] !== 0x50 || b[i + 1] !== 0x54 || b[i + 2] !== 0x48 || b[i + 3] !== 0x30) continue; // "PTH0"
    const len = ((b[i + 4] << 24) | (b[i + 5] << 16) | (b[i + 6] << 8) | b[i + 7]) >>> 0;
    const end = i + 8 + len;
    if (len < 4 || end > b.length) continue;
    const kind = (b[i + 8] << 8) | b[i + 9];
    const count = (b[i + 10] << 8) | b[i + 11];
    const comps: string[] = [];
    let p = i + 12;
    for (let k = 0; k < count && p < end; k++) {
      const n = b[p];
      if (p + 1 + n > end) break;
      comps.push(String.fromCharCode(...b.subarray(p + 1, p + 1 + n)));
      p += 1 + n;
    }
    i = end - 1;
    // Kind 0 is absolute; only one under a symbolic root (a first component such as <instrlib>) can be placed here.
    const symbolic = kind === 0 && /^<[^<>]+>$/.test(comps[0] ?? '');
    if ((kind !== 1 && !symbolic) || comps.length !== count || count < (symbolic ? 2 : 1)) continue;
    const name = comps[comps.length - 1].toLowerCase();
    if (!names.test(name)) continue;
    const prev = out.get(name);
    if (prev && prev.join('/') !== comps.join('/')) twice.add(name);
    out.set(name, comps);
  }
}

/**
 * The file a link path (components from linkPaths) points to among `files` ('/' separated, as `callerRel`): a relative
 * path is resolved against the calling file; a path under a symbolic root goes to the one file whose path ends with
 * the rest of it. Undefined when there is no such file (or more than one), compared without case.
 */
export function linkTarget(callerRel: string, comps: string[], files: Iterable<string>): string | undefined {
  const all = [...files];
  if (/^<[^<>]+>$/.test(comps[0] ?? '')) {
    const tail = comps.slice(1).join('/').toLowerCase();
    const hits = all.filter((f) => f.toLowerCase() === tail || f.toLowerCase().endsWith(`/${tail}`));
    return hits.length === 1 ? hits[0] : undefined;
  }
  const p = resolveLinkPath(callerRel, comps)?.toLowerCase();
  return p === undefined ? undefined : all.find((f) => f.toLowerCase() === p);
}

/** A relative link path (components from linkPaths) resolved against the calling file's path; undefined above the root. */
export function resolveLinkPath(callerRel: string, comps: string[]): string | undefined {
  const parts = callerRel.split('/');
  for (const c of comps) {
    if (c === '') {
      if (parts.length === 0) return undefined;
      parts.pop();
    } else parts.push(c);
  }
  return parts.join('/');
}

function slotTable(vi: DecodedVi): Map<number, { dir: 'in' | 'out'; index: number }> {
  const out = new Map<number, { dir: 'in' | 'out'; index: number }>();
  for (const dir of ['in', 'out'] as const) {
    vi.connector.filter((c) => c.dir === dir).sort((a, b) => a.index - b.index)
      .forEach((c, k) => out.set(c.index, { dir, index: k }));
  }
  return out;
}

function linkDiagram(d: DecodedDiagram, find: (call: DecodedSubVi) => DecodedVi | undefined, counts: { linked: number; open: number }): void {
  const renames = new Map<string, Map<string, string>>();
  for (const n of d.nodes) {
    if (n.kind === 'structure') {
      for (const f of n.frames) linkDiagram(f.diagram, find, counts);
      continue;
    }
    if (n.kind !== 'subvi') continue;
    const callee = find(n);
    if (!callee) {
      counts.open++;
      continue;
    }
    counts.linked++;
    const table = slotTable(callee);
    const ports = new Map<string, string>();
    for (const t of n.terms) {
      if (t.slot === undefined) continue;
      const hit = table.get(t.slot);
      if (!hit) continue;
      const before = `${t.dir}:${t.index}`;
      t.dir = hit.dir;
      t.index = hit.index;
      ports.set(before, `${t.dir}:${t.index}`);
    }
    renames.set(n.id, ports);
  }
  for (const w of d.wires) {
    for (const e of [w.from, w.to]) {
      const p = renames.get(e.node)?.get(e.port);
      if (p) e.port = p;
    }
  }
}

/**
 * Rewrites every subVI call among `vis` (and calls to `known`) from slots to connector ordinals, in place. `resolve`,
 * when given, finds a call's callee first (by its link path); else the callee is found by file name.
 */
export function linkCallSlots(vis: DecodedVi[], known: DecodedVi[] = [],
  resolve?: (caller: DecodedVi, call: DecodedSubVi) => DecodedVi | undefined): { linked: number; open: number } {
  const byName = new Map<string, DecodedVi>();
  for (const v of [...known, ...vis]) byName.set(programName(v.name).toLowerCase(), v);
  const counts = { linked: 0, open: 0 };
  for (const vi of vis) {
    const find = (call: DecodedSubVi) => resolve?.(vi, call) ?? byName.get(programName(call.name).toLowerCase());
    linkDiagram(vi.diagram, find, counts);
  }
  return counts;
}
