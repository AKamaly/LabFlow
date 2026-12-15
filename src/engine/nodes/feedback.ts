// The Feedback Node's catalog entry: palette, Inspector and node reference see it here. The compiler
// builds it itself (compile.ts rewriteFeedback): inside a loop it becomes a register the loop keeps, so evaluate
// below never runs.
import { z } from 'zod';
import { dataTypeSchema } from '../../shared/model/schema';
import type { DataType } from '../../shared/types/datatype';
import type { NodeDef, NodeRegistry } from '../registry';

const configSchema = z.object({ type: dataTypeSchema.default({ k: 'f64' }) });
type Config = { type: DataType };

export const feedbackNode: NodeDef<Config> = {
  kind: 'feedback', title: 'Feedback Node', category: 'Structures',
  aliases: ['feedback', 'previous value', 'last value', 'delay', 'z-1', 'unit delay', 'remember'],
  glyph: '<-', effects: 'pure',
  config: configSchema as unknown as z.ZodType<Config>,
  inputs: (c) => [
    { id: 'in', label: 'value', type: c.type },
    { id: 'init', label: 'initial value', type: c.type, optional: true },
  ],
  outputs: (c) => [{ id: 'out', label: 'previous value', type: c.type }],
  doc: 'Gives the value its input had on the previous iteration of the loop it sits in, so a loop can carry a value '
    + 'forward without a shift register. Place it directly inside a For, While or Timed Loop and set its type in the '
    + 'Inspector. With initial value wired, the first iteration of every loop run gives that value. With it unwired, the '
    + 'node keeps its last value between runs of the loop and between calls of the same program instance (see the '
    + 'program\'s reentrancy setting), starting from the type default.',
  evaluate: () => {
    throw new Error('A Feedback Node works only directly inside a loop.');
  },
};

export function registerFeedback(reg: NodeRegistry): void {
  reg.register(feedbackNode);
}
