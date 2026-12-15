// In-place element structure (`inplace`). Each border pair reads one element of a container, hands it to the
// frame, and writes the frame's new value back: a list element by index, a record field by name, or a variant
// attribute by name. The result equals unbundle, modify, bundle.
//
// Copies (copy on write): a variant attribute is written into a persistent table (no copy). A list or record is
// copied once, shallowly, unless nobody else can see it. That is known only for a value handed over on a "lease":
// - this structure's new container goes only to its loop's `@out.sr:<x>` and the container came from `@in.sr:<x>`
//   with no other reader: the value lives only in the shift register, so the next iteration may edit it;
// - or the new container goes only to another in-place structure's container input in the same frame.
// A lease names the one in-place pair that may edit the object, and it is spent when that pair reads it. Loops drop
// every lease on their shift register values when they start and when they end (releaseLeases), so a value that
// left the loop is never edited where it lies. So an in-place edit in a loop with a shift register copies the list
// once, on the first iteration, and then edits it where it lies; any other wire that holds the list (an index
// tunnel, a second reader, a fan-out) gets its own copy. Elements are never copied.
//
// Ports, for each pair `p` in config.pairs:
// - outside: input `pair:<p>` (the container), input `index:<p>` (index pairs), output `pair:<p>` (the new container);
// - inside: `@in.pair:<p>` (the element) and `@out.pair:<p>` (the new element; unwired leaves it unchanged).
// Tunnels (config.tunnels, mode value) cross the border as on a Sequence frame.
import { z } from 'zod';
import { dataTypeSchema } from '../../shared/model/schema';
import type { DiagramNode, Wire } from '../../shared/model/types';
import { defaultValue, isAssignable, isNumericScalar, typeLabel, type DataType, type Variant } from '../../shared/types/datatype';
import { attrTable, inferType, isVariant, makeVariant, valueMatches } from '../../shared/types/variant';
import { withArticle } from './words';
import type { Call, ExecFrame, ExecNode, InTunnel, OutTunnel, Runtime } from '../exec';
import type { ResolvedPort } from '../registry';
import type { Built, StructCompileApi, StructureKindDef, WireTypes } from './api';

const VOID: DataType = { k: 'void' };
const I32: DataType = { k: 'i32' };
const VARIANT: DataType = { k: 'variant' };

const pairSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['index', 'field', 'attr']),
  name: z.string().optional(),            // field and attr pairs
  type: dataTypeSchema.optional(),        // attr pairs: the attribute's type (default variant)
});
const configSchema = z.object({
  pairs: z.array(pairSchema).default([]),
  tunnels: z.array(z.object({ id: z.string().min(1), dir: z.enum(['in', 'out']), mode: z.enum(['value', 'index', 'last']).default('value') }))
    .default([]),
});

interface PairRun {
  id: string; kind: 'index' | 'field' | 'attr'; name: string; elemType: DataType; elemDefault: unknown;
  outerIn: number; indexIn: number; outerOut: number; frameIn: number; frameOut: number;
  /** This pair's identity for leases (see the header). */
  site: string;
  /** The pair a new container is leased to: this pair again (shift register), another in-place pair, or none. */
  leaseTo: string | null;
}

/** Containers that exactly one in-place pair may edit where they lie, keyed to that pair's site. */
const LEASES = new WeakMap<object, string>();
let copies = 0;

/** Drops any lease on these values (loops call this on their shift register values when they start and end). */
export function releaseLeases(values: readonly unknown[]): void {
  for (const v of values) if (typeof v === 'object' && v !== null) LEASES.delete(v);
}

/** How many list or record copies in-place writes have made in this process (for tests). */
export function inplaceCopies(): number {
  return copies;
}

function compileInplace(api: StructCompileApi, dn: DiagramNode, inc: Map<string, Wire>, wt: WireTypes): Built {
  const en = api.shell(dn, 'ext');
  const title = en.title;
  const bad = (msg: string): Built => {
    api.err('bad-config', `${title}: ${msg}`, { nodeId: dn.id });
    return { node: en, ok: false };
  };
  const parsed = configSchema.safeParse(dn.config ?? {});
  if (!parsed.success) return bad(`bad settings: ${parsed.error.issues[0].path.join('.')}: ${parsed.error.issues[0].message}`);
  const { pairs, tunnels } = parsed.data;
  const frames = dn.frames ?? [];
  if (frames.length !== 1) return bad('it needs exactly one frame.');
  const ids = new Set<string>();
  for (const x of [...pairs, ...tunnels]) {
    if (ids.has(x.id)) return bad(`the id "${x.id}" is used twice.`);
    ids.add(x.id);
  }
  for (const p of pairs) if (p.kind !== 'index' && !p.name) return bad(`pair ${p.id} needs the name of the ${p.kind === 'field' ? 'field' : 'attribute'}.`);

  let ok = true;
  const mismatch = (msg: string, wireId?: string) => {
    api.err('type-mismatch', `${title}: ${msg}`, { nodeId: dn.id, wireId });
    ok = false;
  };
  const inputs: ResolvedPort[] = [];
  const outputs: ResolvedPort[] = [];
  const frameIn: WireTypes = new Map();
  const elemTypes = new Map<string, DataType | undefined>();

  for (const p of pairs) {
    const port = `pair:${p.id}`;
    const w = inc.get(port);
    const C = w ? wt.get(port) : undefined;
    if (!w) {
      api.err('unwired-required', `${title}: pair ${p.id} needs a ${p.kind === 'index' ? 'list' : p.kind === 'field' ? 'record' : 'variant'} wired in.`,
        { nodeId: dn.id });
      ok = false;
    }
    if (w && !C) ok = false;
    let elem: DataType | undefined;
    if (C) {
      if (p.kind === 'index') {
        if (C.k !== 'array') mismatch(`pair ${p.id} needs a list, but the wire brings ${withArticle(typeLabel(C))}.`, w!.id);
        else elem = C.of;
      } else if (p.kind === 'field') {
        if (C.k !== 'record') mismatch(`pair ${p.id} needs a record, but the wire brings ${withArticle(typeLabel(C))}.`, w!.id);
        else {
          elem = C.fields.find((f) => f.name === p.name)?.type;
          if (!elem) mismatch(`the record has no field named "${p.name}".`, w!.id);
        }
      } else if (C.k !== 'variant') {
        mismatch(`pair ${p.id} needs a variant, but the wire brings ${withArticle(typeLabel(C))}.`, w!.id);
      } else {
        elem = p.type ?? VARIANT;
      }
    }
    elemTypes.set(p.id, elem);
    inputs.push({ id: port, label: p.kind === 'index' ? `list ${p.id}` : p.kind === 'field' ? `record ${p.id}` : `variant ${p.id}`,
      type: C ?? VOID, optional: false });
    if (p.kind === 'index') {
      const ip = `index:${p.id}`;
      const it = wt.get(ip);
      if (!inc.has(ip)) {
        api.err('unwired-required', `${title}: pair ${p.id} needs an index wired in.`, { nodeId: dn.id });
        ok = false;
      } else if (it && !isNumericScalar(it)) {
        mismatch(`the index of pair ${p.id} needs a number, but the wire brings ${withArticle(typeLabel(it))}.`, inc.get(ip)!.id);
      }
      inputs.push({ id: ip, label: `index ${p.id}`, type: it && isNumericScalar(it) ? it : I32, optional: false });
    }
    frameIn.set(port, elem);
  }
  const inTun = tunnels.filter((t) => t.dir === 'in');
  const outTun = tunnels.filter((t) => t.dir === 'out');
  for (const t of inTun) {
    const port = `tun:${t.id}`;
    const T = inc.has(port) ? wt.get(port) : undefined;
    if (!inc.has(port)) api.err('unwired-required', `${title}: tunnel ${t.id} needs a wire from outside.`, { nodeId: dn.id });
    if (!T) ok = false;
    inputs.push({ id: port, label: `tunnel ${t.id}`, type: T ?? VOID, optional: false });
    frameIn.set(port, T);
  }
  ok = api.knownPorts(en, inc, new Set(inputs.map((p) => p.id))) && ok;

  const f = frames[0];
  const fpath = api.framePath(dn, f);
  const fr = api.compileFrame(dn, f, frameIn);
  const outIds = new Set([...pairs.map((p) => `pair:${p.id}`), ...outTun.map((t) => `tun:${t.id}`)]);
  for (const [port, o] of fr.out) {
    if (!outIds.has(port)) {
      api.err('type-mismatch', `${title}: there is no output "${port}" inside.`, { nodeId: dn.id, wireId: o.wireId, frame: fpath });
      ok = false;
      continue;
    }
    if (port.startsWith('pair:')) {
      const elem = elemTypes.get(port.slice(5));
      if (elem && o.type) {
        const a = isAssignable(o.type, elem);
        if (a === false) {
          api.err('type-mismatch', `${title}: pair ${port.slice(5)} holds ${withArticle(typeLabel(elem))}, but the wire brings `
            + `${withArticle(typeLabel(o.type))}.`, { nodeId: dn.id, wireId: o.wireId, frame: fpath });
          ok = false;
        } else if (a === 'coerce') {
          api.coercion(fpath, o.wireId, o.type, elem);
        }
      }
    }
  }
  for (const p of pairs) outputs.push({ id: `pair:${p.id}`, label: inputs.find((x) => x.id === `pair:${p.id}`)!.label, type: inputs.find((x) => x.id === `pair:${p.id}`)!.type, optional: false });
  for (const t of outTun) {
    const o = fr.out.get(`tun:${t.id}`);
    if (!o) {
      api.err('unwired-required', `${title}: tunnel ${t.id} has no wire inside.`, { nodeId: dn.id });
      ok = false;
    } else if (!o.type) ok = false;
    outputs.push({ id: `tun:${t.id}`, label: `tunnel ${t.id}`, type: o?.type ?? VOID, optional: false });
  }

  api.finish(en, inputs, outputs, inc);
  const frame = fr.frame;
  const inIdx = (port: string) => inputs.findIndex((p) => p.id === port);
  const outIdx = (port: string) => outputs.findIndex((p) => p.id === port);
  const siteOf = (nodeId: string, pairId: string) => `${api.program.path}|${api.path}|${nodeId}|${pairId}`;
  const runPairs: PairRun[] = pairs.map((p) => {
    const elemType = elemTypes.get(p.id) ?? VOID;
    return {
      id: p.id, kind: p.kind, name: p.name ?? '', elemType, elemDefault: defaultValue(elemType),
      outerIn: inIdx(`pair:${p.id}`), indexIn: inIdx(`index:${p.id}`), outerOut: outIdx(`pair:${p.id}`),
      frameIn: frame.inPorts.indexOf(`pair:${p.id}`), frameOut: frame.outPorts.indexOf(`pair:${p.id}`),
      site: siteOf(dn.id, p.id),
      leaseTo: p.kind === 'attr' ? null : leaseTarget(api, dn.id, p.id, inc.get(`pair:${p.id}`), siteOf),
    };
  });
  en.config = { pairs: runPairs };
  en.struct = {
    frames: [frame], countIn: -1, selectIn: -1,
    inTunnels: inTun.map((t): InTunnel => ({ id: t.id, mode: 'value', outerIn: inIdx(`tun:${t.id}`), frameIn: [frame.inPorts.indexOf(`tun:${t.id}`)],
      elemDefault: undefined })),
    outTunnels: outTun.map((t): OutTunnel => {
      const k = outIdx(`tun:${t.id}`);
      return { id: t.id, mode: 'value', outerOut: k, frameOut: [frame.outPorts.indexOf(`tun:${t.id}`)], seqFrameIn: [-1],
        default: defaultValue(outputs[k].type) };
    }),
    shifts: [], iIn: -1, stopOut: -1, stopWhen: true, matchers: [], defaultFrame: -1,
  };
  return { node: en, ok };
}

/**
 * Who may edit this pair's new container where it lies, or null when another wire could see the edit. The output
 * must have exactly one reader. That reader is either the loop's `@out.sr:<x>` when the container came from
 * `@in.sr:<x>` with no other reader (the value then lives only in the shift register and comes back to this pair),
 * or another in-place structure's container input in the same frame.
 */
function leaseTarget(api: StructCompileApi, nodeId: string, pairId: string, input: Wire | undefined,
  siteOf: (nodeId: string, pairId: string) => string): string | null {
  const port = `pair:${pairId}`;
  const readers = (from: { node: string; port: string }) =>
    api.diagram.wires.filter((x) => x.from.node === from.node && x.from.port === from.port);
  const out = readers({ node: nodeId, port });
  if (out.length !== 1) return null;
  const to = out[0].to;
  if (to.node === '@out' && to.port.startsWith('sr:')) {
    const fromSr = !!input && input.from.node === '@in' && input.from.port === to.port && readers(input.from).length === 1;
    return fromSr ? siteOf(nodeId, pairId) : null;
  }
  const next = api.diagram.nodes.find((x) => x.id === to.node);
  return next && next.kind === 'inplace' && to.port.startsWith('pair:') ? siteOf(next.id, to.port.slice(5)) : null;
}

function readAttr(v: Variant, name: string, type: DataType, fallback: unknown): unknown {
  const table = attrTable(v);
  if (!table.has(name)) return fallback;
  const stored = table.get(name);
  if (type.k === 'variant') return isVariant(stored) ? stored : makeVariant(inferType(stored), stored);
  if (isVariant(stored)) return valueMatches(stored.value, type) ? stored.value : fallback;
  return valueMatches(stored, type) ? stored : fallback;
}

async function runInplace(n: ExecNode, ins: unknown[], _at: ExecFrame, call: Call, rt: Runtime): Promise<unknown[]> {
  const s = n.struct!;
  const pairs = (n.config as { pairs: PairRun[] }).pairs;
  const frame = s.frames[0];
  const inVals = new Array(frame.inPorts.length);
  for (const t of s.inTunnels) if (t.frameIn[0] >= 0) inVals[t.frameIn[0]] = ins[t.outerIn];
  const read = pairs.map((p) => {
    const c = ins[p.outerIn];
    if (p.kind === 'index') {
      const i = Math.trunc(Number(ins[p.indexIn]));
      const list = Array.isArray(c) ? c : [];
      const inRange = Number.isFinite(i) && i >= 0 && i < list.length;
      return { inRange, i, elem: inRange ? list[i] : p.elemDefault };
    }
    if (p.kind === 'field') return { inRange: true, i: 0, elem: (c as Record<string, unknown>)?.[p.name] ?? p.elemDefault };
    return { inRange: isVariant(c), i: 0, elem: isVariant(c) ? readAttr(c, p.name, p.elemType, p.elemDefault) : p.elemDefault };
  });
  pairs.forEach((p, k) => {
    if (p.frameIn >= 0) inVals[p.frameIn] = read[k].elem;
  });

  const o = await rt.runFrame(frame, inVals, call);

  const outs = n.outDefaults.slice();
  pairs.forEach((p, k) => {
    const c = ins[p.outerIn];
    const r = read[k];
    if (p.frameOut < 0 || !r.inRange) {
      outs[p.outerOut] = c;   // nothing written back: the container goes on as it came
      // A container this pair held alone stays exclusive where it goes next; any other stays unleased.
      if (typeof c === 'object' && c !== null && LEASES.get(c) === p.site) {
        if (p.leaseTo) LEASES.set(c, p.leaseTo);
        else LEASES.delete(c);
      }
      return;
    }
    const v = o[p.frameOut];
    if (p.kind === 'attr') {
      const vv = c as Variant;
      outs[p.outerOut] = makeVariant(vv.type, vv.value, attrTable(vv).set(p.name, v));
      return;
    }
    const own = typeof c === 'object' && c !== null && LEASES.get(c) === p.site;
    let target: unknown[] | Record<string, unknown>;
    if (own) {
      LEASES.delete(c);   // spent: only this read may edit it
      target = c as unknown[] | Record<string, unknown>;
    } else {
      copies++;
      target = p.kind === 'index' ? (c as unknown[]).slice() : { ...(c as Record<string, unknown>) };
    }
    if (p.kind === 'index') (target as unknown[])[r.i] = v;
    else (target as Record<string, unknown>)[p.name] = v;
    if (p.leaseTo) LEASES.set(target, p.leaseTo);
    outs[p.outerOut] = target;
  });
  for (const t of s.outTunnels) {
    const fo = t.frameOut[0];
    outs[t.outerOut] = fo >= 0 ? o[fo] : t.default;
  }
  return outs;
}

export const inPlace: StructureKindDef = {
  kind: 'inplace',
  title: 'In Place Element',
  doc: 'Changes one part of a list, record or variant without taking the whole value apart. Each pair on the border '
    + 'reads one element (a list element by index, a record field by name, or a variant attribute by name), hands it '
    + 'to the frame, and puts the frame\'s new value back in the same place. Leave the inner output unwired to keep the '
    + 'element as it was; an index outside the list changes nothing. Used in a loop with a shift register, the list is '
    + 'copied once and then edited where it lies.',
  compile: compileInplace,
  run: runInplace,
};
