// Error nodes. An error value is { status, code, source }; status true means an error is set.
import { z } from 'zod';
import type { ErrorValue } from '../../shared/types/datatype';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { noErr } from './errflow';
import { indexedIds } from './util';

const E = { k: 'error' } as const;

const make: NodeDef = {
  kind: 'err.make', title: 'Make Error', category: 'Errors', aliases: ['make error', 'error', 'raise', 'new error'], glyph: '!+',
  inputs: [
    { id: 'code', label: 'code', type: { k: 'i32' } },
    { id: 'source', label: 'source', type: { k: 'string' }, optional: true, default: '' },
    { id: 'status', label: 'is error', type: { k: 'bool' }, optional: true, default: true },
  ],
  outputs: [{ id: 'value', label: 'error', type: E }], effects: 'pure',
  doc: 'Builds an error value from a code and a source text. The is error input defaults to true; wire false to build a warning-free value that downstream nodes treat as no error.',
  evaluate: (i) => ({ value: { status: i.status === undefined ? true : Boolean(i.status), code: Number(i.code), source: String(i.source ?? '') } }),
};

const merge: NodeDef<{ count: number }> = {
  kind: 'err.merge', title: 'Merge Errors', category: 'Errors', aliases: ['merge errors', 'combine errors', 'first error'], glyph: '!&',
  inputs: (c) => indexedIds(c.count).map((id, n): PortDef => ({ id, label: `error ${n + 1}`, type: E, optional: true, default: noErr() })),
  outputs: [{ id: 'value', label: 'error', type: E }],
  config: z.object({ count: z.number().int().min(1).max(64).default(2) }), effects: 'pure',
  doc: 'Picks one error out of several. It gives the first input that has an error set, or the first input when none has.',
  evaluate: (i, _c, cfg) => {
    const list = indexedIds(cfg.count).map((id) => (i[id] as ErrorValue | undefined) ?? noErr());
    return { value: list.find((e) => e.status) ?? list[0] };
  },
};

const clear: NodeDef = {
  kind: 'err.clear', title: 'Clear Error', category: 'Errors', aliases: ['clear error', 'reset error', 'ignore error'], glyph: '!x',
  inputs: [{ id: 'in', label: 'error', type: E, optional: true, default: noErr() }],
  outputs: [{ id: 'value', label: 'error', type: E }], effects: 'pure',
  doc: 'Drops an error and gives an empty error value, so later nodes carry on as if nothing went wrong.',
  evaluate: () => ({ value: noErr() }),
};

const text: NodeDef = {
  kind: 'err.text', title: 'Error Text', category: 'Errors', aliases: ['error text', 'error message', 'explain error'], glyph: '!"',
  inputs: [{ id: 'in', label: 'error', type: E }], outputs: [{ id: 'value', label: 'text', type: { k: 'string' } }], effects: 'pure',
  doc: 'Turns an error value into a sentence of the form "Error 7 at source". When no error is set the text is empty.',
  evaluate: (i) => {
    const e = i.in as ErrorValue;
    return { value: e.status ? `Error ${e.code} at ${e.source}` : '' };
  },
};

export function registerErrors(reg: NodeRegistry): void {
  for (const d of [make, merge, clear, text]) reg.register(d);
}
