// Small builders shared by model and store tests.
import type { DiagramNode, PanelItem, ProgramDoc } from './types';
import { newProgram } from './schema';

export function node(id: string, kind = 'num.add', x = 0, y = 0, extra: Partial<DiagramNode> = {}): DiagramNode {
  return { id, kind, x, y, config: {}, ...extra };
}

export function item(id: string, role: 'control' | 'indicator' = 'control'): PanelItem {
  return { id, kind: 'numeric', role, label: id, showLabel: true, x: 0, y: 0, w: 80, h: 24,
    type: { k: 'f64' }, value: 0, props: {} };
}

/** A program with nodes n1, n2 and a for loop n5 whose frame f1 holds node m1. */
export function baseDoc(): ProgramDoc {
  const doc = newProgram('Test');
  doc.id = 'doc-1';
  doc.diagram.nodes.push(
    node('n1', 'num.add', 0, 0),
    node('n2', 'num.add', 100, 0),
    node('n5', 'loop.for', 0, 200, {
      w: 300, h: 200, config: { tunnels: [], shifts: [] },
      frames: [
        { id: 'f0', diagram: { nodes: [], wires: [], notes: [] } },
        { id: 'f1', diagram: { nodes: [node('m1', 'num.inc')], wires: [], notes: [] } },
      ],
    }),
  );
  doc.diagram.notes.push({ id: 'note1', x: 5, y: 5, text: 'hello' });
  return doc;
}
