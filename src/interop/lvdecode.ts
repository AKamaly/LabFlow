// Real-file decoder: a resource file's panel and diagram heaps to the decoded model (decoded.ts) that the translator
// reads. Every layout fact used here is recorded, with the file and offset that shows it, in
// docs/interop/FORMAT-NOTES.md. Tag and class numbers are named in lvnames.ts.
//
// What is decoded: panel controls and indicators (label, role, type, position), the connector pane (slot to
// control), diagram terminals, constants (type and value), primitives (by id, terminals by direction and position),
// subVI calls (by label, terminals by connector slot), For and While loops (count, i, stop, tunnels with indexing,
// shift registers), Case structures (frames, selector values, default frame) and wires.
// What is not: free text formatting, colours, fonts, icons, the older "c" heap layout, event structures, sequence
// locals, property and invoke nodes. Anything not decoded becomes a named placeholder, never a guess.
//
// LabVIEW is a trademark of National Instruments.
import type { DataType } from '../shared/types/datatype';
import { InteropError } from './bytes';
import { DECODED_FRAME, type DecodeContext, type DecodedDiagram, type DecodedNode, type DecodedPanelObject, type DecodedStructure,
  type DecodedTerm, type DecodedTunnel, type DecodedVi, type DecodedWire } from './decoded';
import { cls, findAll, intOf, kid, kidsOf, readLvHeap, rectOf, uid, uintOf, ATTR_INDEX, type LvNode } from './lvheap';
import { C, T, primName } from './lvnames';
import { bare, heapDesc, lvDataType, lvValue, readLvTypes, type LvTypes } from './lvtypes';
import { decodeMacRoman } from './bytes';
import { classLinks, linkPaths } from './lvlink';
import { sectionOf, type RsrcFile } from './rsrc';

const ERROR_FIELDS: { name: string; type: DataType }[] = [
  { name: 'status', type: { k: 'bool' } }, { name: 'code', type: { k: 'i32' } }, { name: 'source', type: { k: 'string' } }];

export const OLD_HEAP_MESSAGE = 'This file uses the older heap layout (the "c" variant, LabVIEW 8.x). Its panel and diagram are not decoded yet.';

interface End { node: string; port: string }

/** Statistics a decode leaves behind, for the public results. */
export interface LvDecodeStats {
  prims: Map<number, number>;
  unknownNodes: Map<string, number>;
  wiresTotal: number;
  wiresMapped: number;
}

export function newDecodeStats(): LvDecodeStats {
  return { prims: new Map(), unknownNodes: new Map(), wiresTotal: 0, wiresMapped: 0 };
}

const text = (n: LvNode | undefined): string | undefined => {
  const t = n && findAll(n, (k) => k.tag === T.text && !!k.content)[0];
  return t?.content ? decodeMacRoman(t.content) : undefined;
};

/** The label text of an object: its label part (class 10) inside the parts list, or its label object. */
function labelOf(n: LvNode): string | undefined {
  const parts = kid(n, T.parts);
  const lab = parts?.kids.find((k) => cls(k) === C.label);
  return text(lab) ?? text(kid(n, T.labelObj));
}

/** Flags content as one integer. */
const flags = (n: LvNode | undefined): number => uintOf(kid(n, T.flags)) ?? 0;

function rect(n: LvNode | undefined): { x?: number; y?: number; w?: number; h?: number } {
  const r = rectOf(kid(n, T.bounds));
  if (!r) return {};
  return { x: r.left, y: r.top, w: Math.max(0, r.right - r.left), h: Math.max(0, r.bottom - r.top) };
}

class Decoder {
  types: LvTypes | undefined;
  stats: LvDecodeStats;
  private ends = new Map<number, End>();
  private byUid = new Map<number, LvNode>();
  /** Terminal ids that start a wire (the first terminal of every wire in the heap). */
  private sources = new Set<number>();
  /** Sinks whose wire also feeds another end (a case selector also feeds the tunnel its inner terminals read). */
  private fanout = new Map<number, End>();
  private tunnelSeq = 0;

  constructor(private f: RsrcFile, private ctx: DecodeContext, stats?: LvDecodeStats) {
    this.stats = stats ?? newDecodeStats();
    try {
      this.types = readLvTypes(f);
      if (this.types && ctx.classType) this.types.classType = ctx.classType;
      for (const w of this.types?.warnings ?? []) ctx.warnings.push(w);
    } catch (e) {
      ctx.warnings.push(`The type list could not be read: ${(e as Error).message}`);
    }
  }

  warn(m: string): void {
    if (!this.ctx.warnings.includes(m)) this.ctx.warnings.push(m);
  }

  typeOf(heapIndexNode: LvNode | undefined): DataType {
    const hi = uintOf(heapIndexNode);
    if (hi === undefined || !this.types) return { k: 'void' };
    return lvDataType(this.types, heapDesc(this.types, hi));
  }

  // ---- Panel --------------------------------------------------------------------------

  panel(fp: LvNode): { objects: DecodedPanelObject[]; connector: DecodedVi['connector'] } {
    const objects: DecodedPanelObject[] = [];
    const roles = new Map<number, 'control' | 'indicator'>();
    for (const holder of findAll(fp, (k) => cls(k) === C.panelObject)) {
      const u = uid(holder);
      const dco = kid(holder, T.dataObject);
      if (u === undefined || !dco) continue;
      const role = (flags(dco) & 1) === 1 ? 'indicator' : 'control';
      roles.set(u, role);
      const type = this.typeOf(kid(holder, T.typeIndex));
      const r = rect(dco);
      const o: DecodedPanelObject = {
        id: `fp${u}`, role, style: styleFor(type, role), label: labelOf(dco) ?? `item ${u}`,
        x: r.x ?? 0, y: r.y ?? 0, type,
      };
      if (r.w) o.w = r.w;
      if (r.h) o.h = r.h;
      if (type.k === 'enum') o.items = [...type.items];
      objects.push(o);
    }
    const connector: DecodedVi['connector'] = [];
    const pane = findAll(fp, (k) => k.tag === T.connectorPane)[0];
    let slot = -1;
    for (const s of kid(pane, T.connectorSlots)?.kids ?? []) {
      slot = s.attrs[ATTR_INDEX] ?? slot + 1;
      const ref = uid(kid(s, T.slotRef));
      if (ref === undefined) continue;
      const role = roles.get(ref);
      if (!role) continue;
      connector.push({ object: `fp${ref}`, dir: role === 'control' ? 'in' : 'out', index: slot });
    }
    return { objects, connector };
  }

  // ---- Diagram ------------------------------------------------------------------------

  index(n: LvNode): void {
    for (const k of n.kids) {
      const u = uid(k);
      if (u !== undefined && cls(k) !== undefined && !this.byUid.has(u)) this.byUid.set(u, k);
      if (cls(k) === C.wire) {
        const src = uid(kid(k, T.termList)?.kids[0]);
        if (src !== undefined) this.sources.add(src);
      }
      this.index(k);
    }
  }

  /**
   * A node terminal's direction (FORMAT-NOTES.md 3.7.1). Bit 0x8000 of the terminal's flags is set only on a wired
   * sink, so an unwired input would read as an output. A wire's first terminal is a source. For an unwired terminal,
   * bit 0 of its inner object's flags marks an output (no exception over the set for primitives and calls).
   */
  termDir(t: LvNode): 'in' | 'out' {
    if (flags(t) & 0x8000) return 'in';
    const u = uid(t);
    if (u !== undefined && this.sources.has(u)) return 'out';
    return flags(kid(t, T.owner)) & 1 ? 'out' : 'in';
  }

  /** A frame: its node list, its plane (terminals, constants, inner terms) and its wires. */
  frame(fr: LvNode): DecodedDiagram {
    const d: DecodedDiagram = { nodes: [], wires: [], comments: [] };
    const plane = kid(kid(fr, T.planes), T.object) ?? kidsOf(fr, T.planes)[0]?.kids[0];
    for (const item of kid(plane, T.termList)?.kids ?? []) this.planeItem(item, d);
    for (const item of kid(fr, T.nodeList)?.kids ?? []) {
      if (cls(item) === undefined) continue; // a reference to a plane item, already placed
      this.nodeItem(item, d);
    }
    for (const w of kid(fr, T.wireList)?.kids ?? []) this.wire(w, d);
    if (!d.comments?.length) delete d.comments;
    return d;
  }

  private planeItem(item: LvNode, d: DecodedDiagram): void {
    const c = cls(item);
    const u = uid(item);
    if (u === undefined) return;
    if (c === C.panelTerminal) {
      const ref = uid(kid(item, T.owner));
      const id = `t${u}`;
      d.nodes.push({ kind: 'terminal', id, object: `fp${ref}`, ...rect(item) });
      this.ends.set(u, { node: id, port: 'value' });
      return;
    }
    if (c === C.term) {
      const owner = kid(item, T.owner);
      if (owner && cls(owner) === C.constant) {
        const id = `c${u}`;
        const type = this.typeOf(kid(owner, T.typeIndex));
        const dataNode = kid(owner, T.data);
        let value: unknown;
        const hi = uintOf(kid(owner, T.typeIndex));
        const desc = hi !== undefined && this.types ? heapDesc(this.types, hi) : undefined;
        if (dataNode?.content && this.types) {
          if (bare(desc)?.code === 0x21) value = dataNode.content.some((b) => b !== 0);
          else value = lvValue(this.types, desc, dataNode.content)?.value;
        }
        if (value === undefined) {
          this.warn(`A constant of type ${type.k} could not be read; it uses the default value.`);
          this.stats.unknownNodes.set('constant value', (this.stats.unknownNodes.get('constant value') ?? 0) + 1);
        }
        const r = rect(kid(owner, T.dataObject));
        d.nodes.push({ kind: 'constant', id, type, value, ...r });
        this.ends.set(u, { node: id, port: 'value' });
      }
      return;
    }
    if (c === C.label) {
      const t = text(item);
      const r = rect(item);
      if (t) d.comments?.push({ x: r.x ?? 0, y: r.y ?? 0, text: t });
    }
  }

  private nodeItem(item: LvNode, d: DecodedDiagram): void {
    const c = cls(item)!;
    const u = uid(item) ?? 0;
    const id = `n${u}`;
    const r = rect(item);
    if (c === C.label) {
      const t = text(item);
      if (t) d.comments?.push({ x: r.x ?? 0, y: r.y ?? 0, text: t });
      return;
    }
    if (c === C.primitive) {
      const pid = uintOf(kid(item, T.primId)) ?? -1;
      this.stats.prims.set(pid, (this.stats.prims.get(pid) ?? 0) + 1);
      const terms = this.callTerms(item, id, false);
      const name = primName(pid) ?? `Primitive ${pid}`;
      d.nodes.push({ kind: 'function', id, name, primId: pid, terms, ...r });
      return;
    }
    if (c === C.subVi || c === C.subViOther || c === C.methodCall || c === C.methodCall2) {
      const name = text(kid(item, T.labelObj)) ?? `subVI ${u}`;
      const terms = this.callTerms(item, id, true);
      const node: DecodedNode = { kind: 'subvi', id, name, terms, ...r };
      if (c === C.methodCall || c === C.methodCall2) node.dynamicDispatch = true;
      d.nodes.push(node);
      return;
    }
    const grow = GROWABLE[c];
    if (grow) {
      const node = this.growable(item, id, grow);
      if (node) {
        d.nodes.push({ ...node, ...r });
        return;
      }
    }
    if (c === C.forLoop || c === C.whileLoop) {
      d.nodes.push(this.loop(item, c === C.forLoop ? 'for' : 'while'));
      return;
    }
    if (c === C.caseStructure) {
      d.nodes.push(this.caseStructure(item, d));
      return;
    }
    if (c === C.disable) {
      d.nodes.push(this.disableStructure(item));
      return;
    }
    const terms = kid(item, T.termList)?.kids ?? [];
    if (terms.length === 0) return; // decoration with no terminals
    const name = `Node class ${c}`;
    this.stats.unknownNodes.set(name, (this.stats.unknownNodes.get(name) ?? 0) + 1);
    d.nodes.push({ kind: 'function', id, name, terms: this.callTerms(item, id, false), ...r });
  }

  /**
   * Nodes that grow (bundle, build array, concatenate and the like): one main terminal (tag 0x50 names its inner
   * object) and a list of element terminals in order (tag 0x52). Ordinals: the main terminal first on its side, then
   * any other terminal (the base cluster of a bundle, the element of Initialize Array), then the elements.
   */
  private growable(item: LvNode, id: string, g: Growable): DecodedNode | undefined {
    const mainInner = uid(kid(item, T.mainTerm));
    const order = (kid(item, T.elementList)?.kids ?? []).map(uid);
    const raw = (kid(item, T.termList)?.kids ?? []).map((t) => {
      const inner = kid(t, T.owner);
      return { u: uid(t), inner: uid(inner), hasClass: cls(inner) !== undefined, dir: this.termDir(t),
        field: intOf(kid(inner, T.fieldIndex)) ?? 0, type: this.typeOf(kid(inner, T.typeIndex)) };
    });
    const main = raw.find((t) => t.inner === mainInner && t.hasClass);
    if (!main) return undefined;
    const elems = order.map((o) => raw.find((t) => t.inner === o && t !== main)).filter((t): t is NonNullable<typeof t> => !!t);
    const others = raw.filter((t) => t !== main && !elems.includes(t));
    let name = g.name;
    if (g.byName) name = main.dir === 'in' ? 'Unbundle By Name' : 'Bundle By Name';
    // An error cluster's elements are status, code and source, in that order (lvtypes.ts reads them so).
    const fields = main.type.k === 'record' ? main.type.fields : main.type.k === 'error' ? ERROR_FIELDS : undefined;
    const terms: DecodedTerm[] = [];
    const add = (t: (typeof raw)[number], index: number, withName = false) => {
      const term: DecodedTerm = { dir: t.dir, index, type: t.type };
      if (withName) {
        const f = fields?.[t.field];
        if (f) term.name = f.name;
        else this.warn(`${name}: an element names a field the reader could not resolve.`);
      }
      terms.push(term);
      if (t.u !== undefined) this.ends.set(t.u, { node: id, port: `${t.dir}:${index}` });
    };
    const next = { in: 0, out: 0 };
    add(main, next[main.dir]++);
    const bundle = name === 'Bundle' || name === 'Bundle By Name';
    if (bundle) next.in = 1; // in:0 is the base cluster, wired or not
    for (const t of others) add(t, bundle && t.dir === 'in' ? 0 : next[t.dir]++);
    for (const t of elems) add(t, next[t.dir]++, !!g.byName);
    return { kind: 'function', id, name, terms };
  }

  /** Terminals of a primitive or call. Direction from the term flag; order by position, or by connector slot. */
  private callTerms(item: LvNode, id: string, bySlot: boolean): DecodedTerm[] {
    const raw = (kid(item, T.termList)?.kids ?? []).map((t) => {
      const inner = kid(t, T.owner);
      const pos = rectOf(kid(inner, T.termBounds));
      return { u: uid(t), dir: this.termDir(t), slot: uintOf(kid(inner, bySlot ? T.callSlot : T.termIndex)) ?? 0,
        top: pos?.top ?? 0, left: pos?.left ?? 0, type: this.typeOf(kid(inner, T.typeIndex)) };
    });
    const out: DecodedTerm[] = [];
    for (const dir of ['in', 'out'] as const) {
      const side = raw.filter((t) => t.dir === dir);
      if (!bySlot) side.sort((a, b) => a.top - b.top || a.left - b.left);
      side.forEach((t, k) => {
        const term: DecodedTerm & { slot?: number } = { dir, index: bySlot ? t.slot : k, type: t.type };
        if (bySlot) term.slot = t.slot;
        out.push(term);
        if (t.u !== undefined) this.ends.set(t.u, { node: id, port: `${dir}:${term.index}` });
      });
    }
    return out;
  }

  private frames(item: LvNode): LvNode[] {
    return kid(item, T.frames)?.kids ?? [];
  }

  private loop(item: LvNode, kind: 'for' | 'while'): DecodedStructure {
    const u = uid(item) ?? 0;
    const id = `n${u}`;
    const s: DecodedStructure = { kind: 'structure', structure: kind, id, ...rect(item), frames: [], tunnels: [], shifts: [] };
    const lefts = new Map<number, string>();
    for (const t of kid(item, T.termList)?.kids ?? []) {
      const tu = uid(t);
      const obj = kid(t, T.owner);
      const oc = cls(obj);
      const pair = (kid(obj, T.termList)?.kids ?? []).map(uid);
      const inner = pair[0];
      const outer = tu;
      if (oc === C.loopCount) {
        if (outer !== undefined) this.ends.set(outer, { node: id, port: 'count' });
        continue;
      }
      if (oc === C.loopCondition) {
        // The condition of a conditional tunnel: its inner terminal takes the wire that decides each element.
        const owner = uid(kid(obj, T.tunnelBack));
        if (owner !== undefined && inner !== undefined) this.ends.set(inner, { node: DECODED_FRAME, port: `cond:t${owner}` });
        continue;
      }
      if (oc === C.shiftLeft || oc === C.shiftRight) {
        const leftUid = oc === C.shiftLeft ? uid(obj) : uid(kid(obj, T.shiftPartnerList)?.kids[0]);
        const key = leftUid ?? uid(obj) ?? 0;
        let sid = lefts.get(key);
        if (!sid) {
          sid = `s${key}`;
          lefts.set(key, sid);
          s.shifts!.push({ id: sid, type: this.typeOf(kid(obj, T.typeIndex)) });
        }
        if (outer !== undefined) this.ends.set(outer, { node: id, port: `shift:${sid}` });
        if (inner !== undefined) this.ends.set(inner, { node: DECODED_FRAME, port: `shift:${sid}` });
        continue;
      }
      if (pair.length >= 2) {
        const tid = `t${uid(obj) ?? ++this.tunnelSeq}`;
        const dir: 'in' | 'out' = (flags(obj) & 1) === 1 ? 'out' : 'in';
        const outerType = this.typeOf(kid(obj, T.typeIndex));
        const innerType = this.typeOf(kid(kid(obj, T.innerTunnel), T.typeIndex));
        let mode: DecodedTunnel['mode'] = dir === 'out' ? 'last' : 'value';
        const indexing = uintOf(kid(obj, T.indexFlag));
        if (dir === 'out' && indexing === 2) mode = 'concat';
        else if (dir === 'out' && indexing === 1) mode = 'index';
        else if (outerType.k === 'array' && innerType.k !== 'void' && JSON.stringify(outerType) !== JSON.stringify(innerType)) mode = 'index';
        else if (outerType.k === 'void' && kid(obj, T.indexFlag)) mode = 'index';
        if (dir === 'out' && mode === 'index' && kid(obj, T.condTerminal)) mode = 'conditional';
        s.tunnels.push({ id: tid, dir, mode, type: dir === 'in' ? outerType : outerType });
        if (outer !== undefined) this.ends.set(outer, { node: id, port: `tunnel:${tid}` });
        if (inner !== undefined) this.ends.set(inner, { node: DECODED_FRAME, port: `tunnel:${tid}` });
        continue;
      }
      this.warn(`${kind === 'for' ? 'For' : 'While'} loop: a terminal of class ${oc} is not decoded; its wires are dropped.`);
    }
    for (const inner of kid(kid(item, T.loopIndex), T.termList)?.kids ?? []) {
      const iu = uid(inner);
      if (iu !== undefined) this.ends.set(iu, { node: DECODED_FRAME, port: 'i' });
    }
    const stop = kid(item, T.loopStop);
    for (const inner of kid(stop, T.termList)?.kids ?? []) {
      const iu = uid(inner);
      if (iu !== undefined) this.ends.set(iu, { node: DECODED_FRAME, port: 'stop' });
    }
    if (kind === 'while' || stop) s.stopWhen = flags(stop) & 0x10000 ? 'true' : 'false';
    if (kind === 'for' && stop) s.stopTerminal = true;
    const fr = this.frames(item)[0];
    s.frames.push({ diagram: fr ? this.frame(fr) : { nodes: [], wires: [] } });
    return s;
  }

  private caseStructure(item: LvNode, d: DecodedDiagram): DecodedStructure {
    const u = uid(item) ?? 0;
    const id = `n${u}`;
    const s: DecodedStructure = { kind: 'structure', structure: 'case', id, ...rect(item), frames: [], tunnels: [] };
    const frames = this.frames(item);
    let selType: DataType = { k: 'void' };
    for (const t of kid(item, T.termList)?.kids ?? []) {
      const tu = uid(t);
      const obj = kid(t, T.owner);
      const list = (kid(obj, T.termList)?.kids ?? []).map(uid);
      if (cls(obj) === C.caseSelector) {
        selType = this.typeOf(kid(obj, T.typeIndex));
        if (tu === undefined) continue;
        // The selector's inner terminals (one per frame, then the outer one) carry its value into the frames:
        // they become an input tunnel fed by the selector's own wire.
        const inner = list.slice(0, -1).filter((iu): iu is number => iu !== undefined);
        if (inner.some((iu) => this.sources.has(iu))) {
          const tid = `sel${uid(obj) ?? ++this.tunnelSeq}`;
          s.tunnels.push({ id: tid, dir: 'in', type: selType });
          for (const iu of inner) this.ends.set(iu, { node: DECODED_FRAME, port: `tunnel:${tid}` });
          this.fanout.set(tu, { node: id, port: `tunnel:${tid}` });
        }
        // An error cluster selects directly: LabFlow's Case takes an error and matches its frames on Error and No Error.
        this.ends.set(tu, { node: id, port: 'select' });
        continue;
      }
      if (list.length >= 2) {
        const tid = `t${uid(obj) ?? ++this.tunnelSeq}`;
        const dir: 'in' | 'out' = (flags(obj) & 1) === 1 ? 'out' : 'in';
        const tun: DecodedTunnel = { id: tid, dir, type: this.typeOf(kid(obj, T.typeIndex)) };
        if (dir === 'out') tun.useDefault = true;
        s.tunnels.push(tun);
        if (tu !== undefined) this.ends.set(tu, { node: id, port: `tunnel:${tid}` });
        for (const iu of list.slice(0, -1)) if (iu !== undefined) this.ends.set(iu, { node: DECODED_FRAME, port: `tunnel:${tid}` });
        continue;
      }
      this.warn('Case structure: a terminal is not decoded; its wires are dropped.');
    }
    // Selector values: entries (low, high, frame) and, for text selectors, a sorted string table.
    const strings = (kid(item, T.caseStrings)?.kids ?? []).map((k) => (k.content ? decodeMacRoman(k.content) : ''));
    const sel: string[][] = frames.map(() => []);
    for (const e of kid(item, T.caseEntries)?.kids ?? []) {
      // An absent value is 0, as for every integer record.
      const lo = intOf(kid(e, T.entryLow)) ?? 0;
      const hi = intOf(kid(e, T.entryHigh)) ?? 0;
      const fi = uintOf(kid(e, T.entryFrame)) ?? 0;
      if (!sel[fi]) continue;
      const show = (v: number): string => {
        if (selType.k === 'string') return strings[v] ?? String(v);
        if (selType.k === 'bool') return v ? 'true' : 'false';
        if (selType.k === 'enum') return selType.items[v] ?? String(v);
        if (selType.k === 'error') return v ? 'Error' : 'No Error';
        return String(v);
      };
      const h = hi;
      if (selType.k === 'error') {
        // Value 0 is the No Error frame and 1 the Error frame (FORMAT-NOTES.md 3.7.12).
        if (!sel[fi].includes(show(lo))) sel[fi].push(show(lo));
        continue;
      }
      sel[fi].push(h === lo || selType.k === 'string' || selType.k === 'bool' ? show(lo) : `${show(lo)}..${show(h)}`);
    }
    frames.forEach((fr, k) => {
      const f: DecodedStructure['frames'][number] = { diagram: this.frame(fr) };
      if (sel[k].length) f.selector = sel[k];
      else f.isDefault = true;
      s.frames.push(f);
    });
    return s;
  }

  /**
   * A diagram disable or conditional disable structure (class 205, FORMAT-NOTES.md 3.7.13): frames like a Case, tunnels
   * (class 206) listing one inner terminal per frame and then the outer one, and in 0x20 the index of the frame that
   * was active when the file was saved (absent: 0). Only that frame runs.
   */
  private disableStructure(item: LvNode): DecodedStructure {
    const u = uid(item) ?? 0;
    const id = `n${u}`;
    const s: DecodedStructure = { kind: 'structure', structure: 'disable', id, ...rect(item), frames: [], tunnels: [] };
    for (const t of kid(item, T.termList)?.kids ?? []) {
      const tu = uid(t);
      const obj = kid(t, T.owner);
      const list = (kid(obj, T.termList)?.kids ?? []).map(uid);
      if (list.length < 2) {
        this.warn('Disable structure: a terminal is not decoded; its wires are dropped.');
        continue;
      }
      const tid = `t${uid(obj) ?? ++this.tunnelSeq}`;
      const dir: 'in' | 'out' = (flags(obj) & 1) === 1 ? 'out' : 'in';
      const tun: DecodedTunnel = { id: tid, dir, type: this.typeOf(kid(obj, T.typeIndex)) };
      if (dir === 'out') tun.useDefault = true;
      s.tunnels.push(tun);
      if (tu !== undefined) this.ends.set(tu, { node: id, port: `tunnel:${tid}` });
      for (const iu of list.slice(0, -1)) if (iu !== undefined) this.ends.set(iu, { node: DECODED_FRAME, port: `tunnel:${tid}` });
    }
    const active = uintOf(kid(item, T.activeFrame)) ?? 0;
    this.frames(item).forEach((fr, k) => {
      const f: DecodedStructure['frames'][number] = { diagram: this.frame(fr) };
      if (k === active) f.enabled = true;
      s.frames.push(f);
    });
    return s;
  }

  private wire(w: LvNode, d: DecodedDiagram): void {
    const list = (kid(w, T.termList)?.kids ?? []).map(uid);
    if (list.length < 2) return;
    const [src, ...sinks] = list;
    for (const k of sinks) {
      this.stats.wiresTotal++;
      const from = src !== undefined ? this.ends.get(src) : undefined;
      const to = k !== undefined ? this.ends.get(k) : undefined;
      if (!from || !to) {
        this.warn('A wire touches a terminal that is not decoded; it is dropped.');
        continue;
      }
      this.stats.wiresMapped++;
      const wire: DecodedWire = { from, to };
      d.wires.push(wire);
      const also = k !== undefined ? this.fanout.get(k) : undefined;
      if (also) d.wires.push({ from, to: also });
    }
  }

  // Ends are collected while nodes are decoded; wires of a frame come after its nodes, and inner terms of a
  // structure are registered before its frames are decoded, so every end is known when its wire is read.
  diagram(bd: LvNode): DecodedDiagram {
    this.index(bd);
    const top = findAll(bd, (k) => k.tag === T.topObject)[0];
    if (!top) throw new InteropError('The diagram heap has no top object.');
    return this.frame(top);
  }
}

interface Growable { name: string; byName?: boolean }
/** Object classes of growable nodes, with the function each one is (label evidence in FORMAT-NOTES.md 3.7). */
const GROWABLE: Record<number, Growable> = {
  [C.bundle]: { name: 'Bundle' },
  [C.unbundle]: { name: 'Unbundle' },
  [C.buildArray]: { name: 'Build Array' },
  [C.concatStrings]: { name: 'Concatenate Strings' },
  [C.indexArray]: { name: 'Index Array' },
  [C.initArray]: { name: 'Initialize Array' },
  [C.mergeErrors]: { name: 'Merge Errors' },
  [C.byName]: { name: 'Unbundle By Name', byName: true },
};

function styleFor(t: DataType, role: 'control' | 'indicator'): string {
  switch (t.k) {
    case 'bool': return role === 'control' ? 'switch' : 'led';
    case 'string': return 'string';
    case 'path': return 'path';
    case 'enum': return 'enum';
    case 'array': return 'array';
    case 'record': return 'cluster';
    case 'error': return 'error';
    case 'void': return 'decoration';
    default: return 'numeric';
  }
}

function heapSection(f: RsrcFile, prefix: 'FPH' | 'BDH'): { data: Uint8Array; variant: string } | undefined {
  for (const v of ['b', 'c']) {
    const s = sectionOf(f, `${prefix}${v}`);
    if (s) return { data: s.data, variant: v };
  }
  return undefined;
}

/** The VI's own name: the first block's section name when present. */
function viName(f: RsrcFile): string | undefined {
  return f.blocks.find((b) => b.type === 'LVSR')?.sections[0]?.name;
}

/** Decodes a whole VI. Callers have already refused protected VIs (decodeViFile does). */
export function decodeLvVi(f: RsrcFile, ctx: DecodeContext, stats?: LvDecodeStats): DecodedVi {
  const fpS = heapSection(f, 'FPH');
  const bdS = heapSection(f, 'BDH');
  if (fpS?.variant === 'c' || bdS?.variant === 'c') throw new InteropError(OLD_HEAP_MESSAGE);
  if (!fpS) throw new InteropError('The file has no panel heap.');
  const dec = new Decoder(f, ctx, stats);
  const fp = readLvHeap(fpS.data);
  const { objects, connector } = dec.panel(fp);
  const diagram = bdS ? dec.diagram(readLvHeap(bdS.data)) : { nodes: [], wires: [] };
  const links = linkPaths(f);
  if (links.size) {
    const visit = (d: DecodedDiagram) => {
      for (const n of d.nodes) {
        if (n.kind === 'structure') n.frames.forEach((fr) => visit(fr.diagram));
        else if (n.kind === 'subvi') {
          const p = links.get(n.name.split(':').pop()!.trim().toLowerCase());
          if (p) n.linkPath = p;
        }
      }
    };
    visit(diagram);
  }
  const vi: DecodedVi = { name: viName(f) ?? 'Untitled.vi', panel: { objects }, diagram, connector };
  const classes = classLinks(f);
  if (classes.size) vi.classLinks = Object.fromEntries(classes);
  if (ctx.warnings.length) vi.warnings = [...ctx.warnings];
  return vi;
}

/** Counts every decoded node, frames included, by kind. */
export function countDecoded(d: DecodedDiagram, out: Record<string, number> = {}): Record<string, number> {
  for (const n of d.nodes) {
    const key = n.kind === 'structure' ? `structure:${n.structure}` : n.kind;
    out[key] = (out[key] ?? 0) + 1;
    if (n.kind === 'structure') for (const fr of n.frames) countDecoded(fr.diagram, out);
  }
  return out;
}

export type { DecodedNode };
