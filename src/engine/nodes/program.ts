// Program nodes. The scheduler recognises prog.stop by its kind and ends the run as "stopped" when it fires.
import type { NodeDef, NodeRegistry } from '../registry';

const stop: NodeDef = {
  kind: 'prog.stop', title: 'Stop Program', category: 'Program', aliases: ['stop', 'end', 'quit', 'halt', 'exit'],
  glyph: 'stop', effects: 'pure',
  inputs: [], outputs: [],
  doc: 'Ends the whole run as soon as it executes, as if the user pressed Abort, but the run is reported as stopped rather than aborted. Put it in a Case frame to stop on a condition.',
  evaluate: () => ({}),
};

export function registerProgram(reg: NodeRegistry): void {
  reg.register(stop);
}
