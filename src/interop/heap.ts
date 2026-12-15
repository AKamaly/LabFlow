// The heap reader: decompresses a heap section and turns its tag stream into a tree of objects.
// The stream framing and the class-id table come from a HeapCodecTable (format.ts). The table that ships is empty,
// so without a filled-in table readHeap refuses with a plain message. The machinery here (decompression, nesting,
// attribute decoding, limits) is tested with a synthetic codec.
//
// LabVIEW is a trademark of National Instruments.
import { inflateSync } from 'node:zlib';
import { Cursor, InteropError } from './bytes';
import { PENDING_NOTE, activeProfile, type HeapCodecTable, type HeapNode } from './format';

export type { HeapNode, HeapCodecTable, HeapRecord, HeapFraming, HeapClassCodec, HeapAttrCodec } from './format';

/** The class id of the synthetic root that holds the stream's top-level objects. */
export const HEAP_ROOT = -1;

export interface ReadHeapOptions {
  codecs?: HeapCodecTable;
  /** Unknown class ids are reported here, one line per id. */
  warnings?: string[];
  maxDepth?: number;
  maxNodes?: number;
  /** Largest inflated size accepted, in bytes. */
  maxInflated?: number;
}

const DEFAULTS = { maxDepth: 256, maxNodes: 2_000_000, maxInflated: 256 * 1024 * 1024 };

function inflate(section: Uint8Array, codecs: HeapCodecTable, maxInflated: number): Uint8Array {
  if (codecs.compression === 'none') return section;
  let body = section;
  let expected: number | undefined;
  if (codecs.compression === 'zlib-sized') {
    const c = new Cursor(section, 'heap section');
    expected = c.u32();
    body = section.subarray(4);
  }
  let out: Uint8Array;
  try {
    out = new Uint8Array(inflateSync(body, { maxOutputLength: maxInflated }));
  } catch (e) {
    throw new InteropError(`The heap could not be decompressed: ${(e as Error).message}`);
  }
  if (expected !== undefined && out.length !== expected) {
    throw new InteropError(`The heap is damaged: its size prefix says ${expected} bytes but it inflates to ${out.length}.`);
  }
  return out;
}

export function readHeap(section: Uint8Array, opts: ReadHeapOptions = {}): HeapNode {
  const codecs = opts.codecs ?? activeProfile().heap;
  const maxDepth = opts.maxDepth ?? DEFAULTS.maxDepth;
  const maxNodes = opts.maxNodes ?? DEFAULTS.maxNodes;
  if (codecs.tree) return codecs.tree(section, opts.maxInflated ?? DEFAULTS.maxInflated);
  if (!codecs.framing) throw new InteropError(`Heap decoding is not available yet: ${PENDING_NOTE}.`);
  const framing = codecs.framing;

  const c = new Cursor(inflate(section, codecs, opts.maxInflated ?? DEFAULTS.maxInflated), 'heap');
  const root: HeapNode = { classId: HEAP_ROOT, attrs: {}, children: [] };
  const stack: HeapNode[] = [root];
  const unknown = new Map<number, number>();
  const multi = new WeakMap<HeapNode, Set<string>>();
  let nodes = 0;

  const add = (classId: number): HeapNode => {
    if (++nodes > maxNodes) throw new InteropError(`The heap has more than ${maxNodes} objects.`);
    const codec = codecs.classes[classId];
    if (!codec) unknown.set(classId, (unknown.get(classId) ?? 0) + 1);
    const node: HeapNode = { classId, className: codec?.name, attrs: {}, children: [] };
    stack[stack.length - 1].children.push(node);
    return node;
  };

  loop: while (!c.done) {
    const before = c.pos;
    const rec = framing.next(c);
    if (c.pos <= before) throw new InteropError(`The heap framing did not advance at byte ${before}.`);
    const top = stack[stack.length - 1];
    switch (rec.op) {
      case 'end':
        break loop;
      case 'leaf':
        add(rec.classId);
        break;
      case 'open': {
        const node = add(rec.classId);
        stack.push(node);
        if (stack.length - 1 > maxDepth) throw new InteropError(`The heap nests deeper than ${maxDepth} objects.`);
        break;
      }
      case 'close':
        if (stack.length === 1) throw new InteropError(`The heap closes more objects than it opens (byte ${before}).`);
        if (rec.classId !== undefined && rec.classId !== top.classId) {
          throw new InteropError(`The heap closes class ${rec.classId} but class ${top.classId} is open (byte ${before}).`);
        }
        stack.pop();
        break;
      case 'attr': {
        const own = codecs.classes[top.classId];
        const codec = own?.attrs?.[rec.tag] ?? codecs.commonAttrs?.[rec.tag];
        let key = `tag:${rec.tag}`;
        let value: unknown = rec.value;
        if (codec) {
          key = codec.name;
          try {
            value = codec.decode(rec.value);
          } catch (e) {
            const cls = own ? `${top.classId} (${own.name})` : String(top.classId);
            throw new InteropError(`The heap attribute could not be read: class ${cls}, tag ${rec.tag}: ${(e as Error).message}`);
          }
        }
        if (key in top.attrs) {
          // A repeated attribute becomes a list of every value, in stream order.
          let keys = multi.get(top);
          if (!keys) multi.set(top, (keys = new Set()));
          top.attrs[key] = keys.has(key) ? [...(top.attrs[key] as unknown[]), value] : [top.attrs[key], value];
          keys.add(key);
        } else {
          top.attrs[key] = value;
        }
        break;
      }
    }
  }
  if (stack.length > 1) throw new InteropError(`The heap ends inside ${stack.length - 1} open objects.`);
  for (const [id, n] of unknown) opts.warnings?.push(`Unknown heap class id ${id} (seen ${n} time${n === 1 ? '' : 's'}).`);
  return root;
}
