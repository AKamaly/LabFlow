// Wiring from the keyboard. The state machine alone, then the add-two-numbers program built with it and
// run on the real engine: the keyboard's wires go through the same endpoint mapping and connect ops as the mouse.
import { describe, expect, it } from 'vitest';
import { compile } from '../../engine/compile';
import { hostDeps } from '../../engine/host-deps';
import { run } from '../../engine/scheduler';
import { memIO } from '../../engine/test-fixtures';
import { describe as describeCatalog } from '../../shared/catalog';
import { applyOp } from '../../shared/model/apply';
import { newProgram } from '../../shared/model/schema';
import type { EditOp, ProgramDoc } from '../../shared/model/types';
import { addPanelItemOp } from '../panel/ops';
import { Catalog } from '../store/catalog';
import { connectOps, endpointFromFlow } from './connect-ops';
import { nearestAny, nearestInDirection, type Box, type Dir } from './keynav';
import { startWire, wireHint, wireKey, type KPort, type WireEnv, type WireMode, type WireStep } from './keywire';
import { handleId, toFlow, type FlowNode } from './to-flow';

// ---- the state machine on a fake canvas ----
const PORTS: Record<string, KPort[]> = {
  a: [{ handle: 'o:value', dir: 'out', name: 'value' }],
  b: [{ handle: 'o:value', dir: 'out', name: 'value' }],
  add: [
    { handle: 'i:a', dir: 'in', name: 'a' }, { handle: 'i:b', dir: 'in', name: 'b' }, { handle: 'o:value', dir: 'out', name: 'sum' },
  ],
  out: [{ handle: 'i:value', dir: 'in', name: 'value' }],
  lonely: [],
};
const BOXES: Box[] = [
  { id: 'a', x: 0, y: 0, w: 48, h: 48 }, { id: 'b', x: 0, y: 100, w: 48, h: 48 },
  { id: 'add', x: 200, y: 40, w: 48, h: 48 }, { id: 'out', x: 400, y: 40, w: 48, h: 48 }, { id: 'lonely', x: 200, y: 400, w: 48, h: 48 },
];
const fake = (boxes: Box[] = BOXES): WireEnv => ({
  portsOf: (n) => PORTS[n] ?? [],
  nameOf: (n) => n.toUpperCase(),
  nearest: (node: string, dir: Dir | null, exclude: string) => {
    const from = boxes.find((b) => b.id === node)!;
    const others = boxes.filter((b) => b.id !== exclude);
    return dir ? nearestInDirection(from, others, dir) : nearestAny(from, others);
  },
});

function keys(mode: WireMode | null, seq: string[], env: WireEnv): { mode: WireMode | null; steps: WireStep[] } {
  const steps: WireStep[] = [];
  for (const k of seq) {
    if (!mode) throw new Error(`left wire mode before ${k}`);
    const r = wireKey(mode, k, env);
    steps.push(r);
    mode = r.mode;
  }
  return { mode, steps };
}

describe('keyboard wiring state machine', () => {
  it('W lists the ports; Enter takes one and moves to the nearest node on the far side', () => {
    const env = fake();
    const s = startWire('a', env);
    expect(s.mode).toMatchObject({ step: 'from', node: 'a', index: 0 });
    expect(s.say).toContain('A');
    const r = wireKey(s.mode!, 'Enter', env);
    // An output looks right first: Add is the nearest node that way.
    expect(r.mode).toMatchObject({ step: 'target', node: 'add', from: { node: 'a', port: { handle: 'o:value' } } });
    expect(r.focus).toBe('add');
  });

  it('picks the target port with arrows and asks for the wire output end first', () => {
    const env = fake();
    const { steps } = keys(startWire('b', env).mode, ['Enter', 'Enter', 'ArrowDown', 'Enter'], env);
    // Add's inputs only (its output is on the same side as b's): a, then ArrowDown to b.
    expect(steps[1].mode).toMatchObject({ step: 'to', ports: [{ handle: 'i:a' }, { handle: 'i:b' }] });
    expect(steps[3].connect).toEqual({ source: 'b', sourceHandle: 'o:value', target: 'add', targetHandle: 'i:b' });
    // The editor decides whether the wire is made, so the mode stays on the last step until it says so.
    expect(steps[3].mode).toMatchObject({ step: 'to' });
  });

  it('starting from an input looks left and lists outputs, and the connection still runs output to input', () => {
    const env = fake();
    const s = startWire('out', env);
    const { steps } = keys(s.mode, ['Enter', 'Enter', 'Enter'], env);
    expect(steps[0].mode).toMatchObject({ step: 'target', node: 'add' });
    expect(steps[1].mode).toMatchObject({ step: 'to', ports: [{ handle: 'o:value' }] });
    expect(steps[2].connect).toEqual({ source: 'add', sourceHandle: 'o:value', target: 'out', targetHandle: 'i:value' });
  });

  it('arrows in the target step move between nodes and never land on the source', () => {
    const env = fake();
    const { steps, mode } = keys(startWire('a', env).mode, ['Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp'], env);
    expect(steps[1].mode).toMatchObject({ step: 'target', node: 'b' });   // left of Add: b (a is the source)
    expect(steps[2].mode).toMatchObject({ node: 'add' });
    expect(steps[3].say).toBe('No node that way.');
    expect(mode).toMatchObject({ step: 'target', node: 'add' });
  });

  it('port lists wrap around', () => {
    const env = fake();
    const s = startWire('add', env);
    const { mode } = keys(s.mode, ['ArrowUp'], env);
    expect(mode).toMatchObject({ step: 'from', index: 2 });
  });

  it('Escape steps back, and leaves wire mode from the first step', () => {
    const env = fake();
    const { steps } = keys(startWire('a', env).mode, ['Enter', 'Enter', 'Escape', 'Escape', 'Escape'], env);
    expect(steps[2].mode).toMatchObject({ step: 'target', node: 'add' });
    expect(steps[3].mode).toMatchObject({ step: 'from', node: 'a' });
    expect(steps[3].focus).toBe('a');
    expect(steps[4].mode).toBeNull();
    expect(steps[4].say).toBe('Wiring cancelled.');
  });

  it('says why when there is nothing to wire', () => {
    const env = fake();
    expect(startWire('lonely', env)).toMatchObject({ mode: null, say: 'LONELY has no ports to wire.' });
    // Target with no inputs (a control): Enter stays and says so.
    const r = keys(startWire('add', env).mode, ['ArrowUp', 'Enter', 'ArrowLeft', 'ArrowUp', 'Enter'], env);
    expect(r.steps[1].mode).toMatchObject({ step: 'target' });
    expect(r.mode).toMatchObject({ step: 'target', node: 'a' });
    expect(r.steps[4].say).toBe('A has no inputs.');
    // Alone on the diagram: nothing to wire to.
    const alone = fake([BOXES[0]]);
    expect(wireKey(startWire('a', alone).mode!, 'Enter', alone)).toMatchObject({ mode: null, say: 'There is no other node to wire to.' });
  });

  it('ignores other keys and modifiers are left to the editor', () => {
    const env = fake();
    const s = startWire('a', env).mode!;
    expect(wireKey(s, 'x', env)).toMatchObject({ handled: false, mode: s });
  });

  it('the hint line names each step', () => {
    const env = fake();
    const s = startWire('a', env).mode!;
    expect(wireHint(s, env)).toContain('Wire from A: value');
    const t = wireKey(s, 'Enter', env).mode!;
    expect(wireHint(t, env)).toContain('to ADD');
  });
});

// ---- add-two-numbers, wired with the keyboard on the flow the canvas draws ----
const deps = hostDeps();
const catalog = new Catalog(describeCatalog(deps.registry));
let seq = 0;
const newId = () => `${++seq}`;

/** The handles the views draw for a node, as the editor reads them from the canvas. */
function portsFromFlow(n: FlowNode): KPort[] {
  if (n.type === 'lfNode') {
    return [
      ...n.data.inputs.map((p) => ({ handle: handleId('i', p.id), dir: 'in' as const, name: p.label })),
      ...n.data.outputs.map((p) => ({ handle: handleId('o', p.id), dir: 'out' as const, name: p.label })),
    ];
  }
  if (n.type === 'lfTerminal') {
    return [n.data.role === 'control' ? { handle: handleId('o', 'value'), dir: 'out', name: 'value' } : { handle: handleId('i', 'value'), dir: 'in', name: 'value' }];
  }
  if (n.type === 'lfConst') return [{ handle: handleId('o', 'value'), dir: 'out', name: 'value' }];
  return [];
}

describe('add-two-numbers wired from the keyboard', () => {
  it('builds, compiles and runs: 5 + 7 = 12', async () => {
    let doc: ProgramDoc = newProgram('Add Two Numbers');
    const apply = (ops: EditOp[]) => {
      doc = ops.reduce(applyOp, doc);
    };
    const x = addPanelItemOp(doc, 'numeric', 'control', { x: 0, y: 0 }, newId);
    apply([x]);
    const y = addPanelItemOp(doc, 'numeric', 'control', { x: 0, y: 60 }, newId);
    apply([y]);
    const sum = addPanelItemOp(doc, 'numeric', 'indicator', { x: 200, y: 0 }, newId);
    apply([sum]);
    if (x.op !== 'addPanelItem' || y.op !== 'addPanelItem' || sum.op !== 'addPanelItem') throw new Error('expected panel items');
    apply([
      { op: 'moveNodes', frame: '', moves: [
        { id: x.terminal.id, x: 0, y: 0 }, { id: y.terminal.id, x: 0, y: 96 }, { id: sum.terminal.id, x: 400, y: 48 }] },
      { op: 'addNode', frame: '', node: { id: 'add', kind: 'num.add', x: 200, y: 48, config: {} } },
    ]);

    const flow = () => toFlow(doc.diagram, '', catalog, [], new Set(), { items: doc.panel.items }).nodes;
    const env: WireEnv = {
      portsOf: (id) => {
        const n = flow().find((f) => f.id === id);
        return n ? portsFromFlow(n) : [];
      },
      nameOf: (id) => id,
      nearest: (node, dir, exclude) => {
        const boxes = flow().map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, w: 48, h: 48 }));
        const from = boxes.find((b) => b.id === node)!;
        const others = boxes.filter((b) => b.id !== exclude);
        return dir ? nearestInDirection(from, others, dir) : nearestAny(from, others);
      },
    };
    // Press keys from a selected node until a wire comes out; make it the way the editor does.
    const wireFrom = (start: string, seqKeys: string[]) => {
      let mode = startWire(start, env).mode;
      for (const k of seqKeys) {
        const r = wireKey(mode!, k, env);
        mode = r.mode;
        if (r.connect) {
          const nodes = flow();
          const from = endpointFromFlow(nodes.find((n) => n.id === r.connect!.source), r.connect.sourceHandle);
          const to = endpointFromFlow(nodes.find((n) => n.id === r.connect!.target), r.connect.targetHandle);
          apply(connectOps(doc, from!, to!));
          return;
        }
      }
      throw new Error('no wire made');
    };
    wireFrom(x.terminal.id, ['Enter', 'Enter', 'Enter']);                  // x: value -> Add a
    wireFrom(y.terminal.id, ['Enter', 'Enter', 'ArrowDown', 'Enter']);     // y: value -> Add b
    wireFrom('add', ['ArrowDown', 'ArrowDown', 'Enter', 'Enter', 'Enter']); // Add: sum (third port) -> indicator
    expect(doc.diagram.wires.map((w) => `${w.from.node}.${w.from.port}>${w.to.node}.${w.to.port}`).sort()).toEqual([
      `${x.terminal.id}.value>add.a`, `${y.terminal.id}.value>add.b`, `add.value>${sum.terminal.id}.value`,
    ].sort());

    const path = '/t/add.lfp';
    const c = compile(path, (p) => (p === path ? doc : undefined), deps.registry);
    if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('\n'));
    const io = memIO({ [x.item.id]: 5, [y.item.id]: 7 });
    const result = await run(c.graph, io, 'kbd-add').done;
    expect(result.status).toBe('ok');
    expect(io.indicator(sum.item.id)).toBe(12);
  });
});
