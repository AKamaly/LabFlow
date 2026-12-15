// The classic first program, built only with the editor's own ops (what the mouse gestures produce): a While loop,
// a Stop button wired to its stop terminal, a random number into a chart. Then run on the real engine: the button
// is read every iteration, the chart gets a value every iteration, and pressing Stop ends the run.
import { describe, expect, it } from 'vitest';
import { compile } from '../../engine/compile';
import { hostDeps } from '../../engine/host-deps';
import { run } from '../../engine/scheduler';
import { memIO } from '../../engine/test-fixtures';
import { applyOp, resolveFrame } from '../../shared/model/apply';
import { newProgram, programSchema } from '../../shared/model/schema';
import type { EditOp, ProgramDoc } from '../../shared/model/types';
import { addPanelItemOp } from '../panel/ops';
import { connectOps } from './connect-ops';
import { newStructure } from './create';
import { createForPortOps } from './port-create';
import { reparentOps } from './reparent';

const deps = hostDeps();
let seq = 0;
const newId = () => `${++seq}`;
const apply = (doc: ProgramDoc, ops: EditOp[]) => ops.reduce(applyOp, doc);

async function runUntilStopped(doc: ProgramDoc, stopItem: string, chartItem: string, pressAfter: number) {
  const path = '/t/stop.lfp';
  const c = compile(path, (p) => (p === path ? doc : undefined), deps.registry);
  if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('\n'));
  const io = memIO({ [stopItem]: false });
  let reads = 0;
  // The user presses Stop after a few iterations: a latch reads true once.
  io.readControl = (_p, _c, id) => {
    if (id !== stopItem) return io.controls[id];
    reads++;
    return reads >= pressAfter;
  };
  const result = await run(c.graph, io, 'stop-loop').done;
  const chartWrites = io.events.filter((e) => e.t === 'indicator' && e.itemId === chartItem).length;
  return { result, reads, chartWrites };
}

describe('the stop-button loop, built with editor ops', () => {
  it('a terminal dragged into the loop and wired to stop is read every iteration; the chart inside updates each time', async () => {
    let doc = newProgram('Stop');
    // Panel: a Stop button and a chart (their terminals start in the top diagram).
    const btn = addPanelItemOp(doc, 'button', 'control', { x: 0, y: 0 }, newId);
    doc = apply(doc, [btn]);
    const chart = addPanelItemOp(doc, 'chart', 'indicator', { x: 0, y: 60 }, newId);
    doc = apply(doc, [chart]);
    if (btn.op !== 'addPanelItem' || chart.op !== 'addPanelItem') throw new Error('expected panel items');
    // Diagram: a While loop, a random number inside it.
    doc = apply(doc, [{ op: 'addNode', frame: '', node: newStructure('loop.while', 'L', 200, 40) }]);
    doc = apply(doc, [{ op: 'addNode', frame: 'L/f0', node: { id: 'r', kind: 'num.random', x: 40, y: 40, config: {} } }]);
    // Drag both terminals into the loop.
    const moved = reparentOps(doc, '', [{ id: btn.terminal.id, x: 200, y: 140 }, { id: chart.terminal.id, x: 200, y: 40 }], 'L/f0')!;
    doc = apply(doc, moved.ops);
    const b = moved.ids.get(btn.terminal.id)!;
    const ch = moved.ids.get(chart.terminal.id)!;
    // Wire them as the mouse would.
    doc = apply(doc, connectOps(doc, { frame: 'L/f0', ref: { node: b, port: 'value' } }, { frame: 'L/f0', ref: { node: '@out', port: 'stop' } }));
    doc = apply(doc, connectOps(doc, { frame: 'L/f0', ref: { node: 'r', port: 'value' } }, { frame: 'L/f0', ref: { node: ch, port: 'value' } }));
    expect(programSchema.safeParse(doc).success).toBe(true);
    expect(doc.diagram.nodes.map((n) => n.id)).toEqual(['L']);
    expect(resolveFrame(doc.diagram, 'L/f0').wires).toHaveLength(2);

    const { result, reads, chartWrites } = await runUntilStopped(doc, btn.item.id, chart.item.id, 5);
    expect(result.status).toBe('ok');
    expect(reads).toBe(5);
    expect(chartWrites).toBe(5);
  });

  it('the same program with Create Control on the stop terminal: a Stop button inside the loop, wired', async () => {
    let doc = newProgram('Stop2');
    doc = apply(doc, [{ op: 'addNode', frame: '', node: newStructure('loop.while', 'L', 200, 40) }]);
    const r = createForPortOps(doc, { frame: 'L/f0', ref: { node: '@out', port: 'stop' }, dir: 'in', type: { k: 'bool' }, label: 'Stop', stop: true, at: { x: 300, y: 180 } },
      'control', newId)!;
    doc = apply(doc, r.ops);
    const item = doc.panel.items[0];
    expect(item).toMatchObject({ kind: 'button', role: 'control', label: 'Stop', props: { mechanical: 'latch' } });
    expect(r.node.frame).toBe('L/f0');
    expect(resolveFrame(doc.diagram, 'L/f0').wires).toEqual([expect.objectContaining({ from: { node: r.node.id, port: 'value' }, to: { node: '@out', port: 'stop' } })]);
    const { result, reads } = await runUntilStopped(doc, item.id, 'none', 3);
    expect(result.status).toBe('ok');
    expect(reads).toBe(3);
  });
});
