// Logic nodes on true/false values (and lists of them, element by element).
import type { NodeDef, NodeRegistry } from '../registry';
import { broadcast } from './util';

const B = { k: 'bool' } as const;

function gate(kind: string, title: string, glyph: string, aliases: string[], doc: string, f: (a: boolean, b: boolean) => boolean): NodeDef {
  return {
    kind, title, category: 'Logic', aliases, glyph,
    inputs: [{ id: 'a', label: 'a', type: B }, { id: 'b', label: 'b', type: B }],
    outputs: [{ id: 'value', label: 'result', type: B }], effects: 'pure', doc,
    evaluate: (i) => ({ value: broadcast([i.a, i.b], ([a, b]) => f(Boolean(a), Boolean(b))) }),
  };
}

const not: NodeDef = {
  kind: 'bool.not', title: 'Not', category: 'Logic', aliases: ['!', 'invert', 'not', 'negate'], glyph: '!',
  inputs: [{ id: 'a', label: 'a', type: B }], outputs: [{ id: 'value', label: 'result', type: B }], effects: 'pure',
  doc: 'Flips true to false and false to true.',
  evaluate: (i) => ({ value: broadcast([i.a], ([a]) => !a) }),
};

export function registerLogic(reg: NodeRegistry): void {
  reg.register(gate('bool.and', 'And', '&', ['and', '&&'], 'Gives true only when both inputs are true.', (a, b) => a && b));
  reg.register(gate('bool.or', 'Or', '|', ['or', '||'], 'Gives true when at least one input is true.', (a, b) => a || b));
  reg.register(gate('bool.xor', 'Exclusive Or', '^', ['xor', 'exclusive or'], 'Gives true when exactly one of the two inputs is true.', (a, b) => a !== b));
  reg.register(not);
}
