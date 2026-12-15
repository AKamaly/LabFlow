// I5 of the final engine review: git merge and Compare carry event structure events, timeout frames, frame
// settings and the generic flag. Conflicts are reported, never dropped.
import { describe, expect, it } from 'vitest';
import { diffPrograms } from './diff';
import { mergePrograms } from './merge';
import { newProgram } from './schema';
import type { ProgramDoc } from './types';

const empty = () => ({ nodes: [], wires: [], notes: [] });

function base(): ProgramDoc {
  const doc = newProgram('Events');
  doc.id = 'doc-ev';
  doc.generic = true;
  doc.panel.items.push({ id: 'btn', kind: 'button', role: 'control', label: 'Go', showLabel: true, x: 0, y: 0, w: 60, h: 24,
    type: { k: 'bool' }, value: false, props: {} });
  doc.diagram.nodes.push(
    { id: 'ev', kind: 'event', x: 0, y: 0, w: 300, h: 200, config: { tunnels: [], dynamic: [] }, frames: [
      { id: 'f0', events: [{ source: 'btn', type: 'valueChange' }], diagram: empty() },
      { id: 'f1', isTimeout: true, events: [], diagram: empty() },
    ] },
    { id: 'dis', kind: 'disable.cond', x: 0, y: 300, w: 300, h: 200, config: { tunnels: [] }, frames: [
      { id: 'f0', config: { condition: 'TARGET == "mac"', label: 'Mac' }, diagram: empty() },
      { id: 'f1', isDefault: true, config: { label: 'Other' }, diagram: empty() },
    ] },
  );
  return doc;
}

describe('merge and compare keep events, timeout frames, frame settings and generic (I5)', () => {
  it('a merge where theirs only renames keeps every frame field and the generic flag, with no conflicts', () => {
    const b = base();
    const o = base();
    const t = base();
    t.name = 'Renamed';
    const r = mergePrograms(b, o, t);
    expect(r.conflicts).toEqual([]);
    expect(r.doc).toEqual({ ...o, name: 'Renamed' });
  });

  it('a change on one side to events, timeout, frame config or generic is taken', () => {
    const b = base();
    const o = base();
    const t = base();
    t.diagram.nodes[0].frames![0].events = [{ source: 'btn', type: 'mouseDown' }];
    t.diagram.nodes[1].frames![0].config = { condition: 'TARGET == "windows"', label: 'Mac' };
    o.diagram.nodes[1].frames![1].config = { label: 'Everything else' };
    o.generic = false;
    const r = mergePrograms(b, o, t);
    expect(r.conflicts).toEqual([]);
    expect(r.doc.diagram.nodes[0].frames![0].events).toEqual([{ source: 'btn', type: 'mouseDown' }]);
    expect(r.doc.diagram.nodes[0].frames![1].isTimeout).toBe(true);
    expect(r.doc.diagram.nodes[1].frames![0].config).toEqual({ condition: 'TARGET == "windows"', label: 'Mac' });
    expect(r.doc.diagram.nodes[1].frames![1].config).toEqual({ label: 'Everything else' });
    expect(r.doc.generic).toBe(false);
  });

  it('both sides changing the same frame\'s events or condition differently is a conflict, never dropped', () => {
    const b = base();
    const o = base();
    const t = base();
    o.diagram.nodes[0].frames![0].events = [{ source: 'btn', type: 'keyDown' }];
    t.diagram.nodes[0].frames![0].events = [{ source: 'panel', type: 'panelClose' }];
    o.diagram.nodes[1].frames![0].config = { condition: 'A', label: 'Mac' };
    t.diagram.nodes[1].frames![0].config = { condition: 'B', label: 'Mac' };
    const r = mergePrograms(b, o, t);
    expect(r.conflicts.map((c) => c.path).sort()).toEqual([
      'diagram.nodes.dis.frames.f0.config.condition', 'diagram.nodes.ev.frames.f0.events',
    ]);
    expect(r.doc.diagram.nodes[0].frames![0].events).toEqual([{ source: 'btn', type: 'keyDown' }]);
  });

  it('Compare sees changed events, timeout, frame config and generic', () => {
    const a = base();
    const b = base();
    b.diagram.nodes[0].frames![0].events = [{ source: 'btn', type: 'mouseDown' }];
    b.diagram.nodes[0].frames![1].isTimeout = false;
    b.diagram.nodes[1].frames![0].config = { condition: 'X', label: 'Mac' };
    b.generic = false;
    const d = diffPrograms(a, b);
    expect(d.isEmpty).toBe(false);
    const paths = d.nodes.changed.flatMap((c) => c.changes.map((x) => `${c.id}:${x.path}`));
    expect(paths).toEqual(expect.arrayContaining(['ev:frames.f0.events', 'ev:frames.f1.isTimeout', 'dis:frames.f0.config.condition']));
    expect(d.meta.map((m) => m.path)).toContain('generic');
  });
});
