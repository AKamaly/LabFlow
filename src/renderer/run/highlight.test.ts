import { describe, expect, it } from 'vitest';
import { newProgram } from '../../shared/model/schema';
import { ProgramBuilder } from '../../engine/test-fixtures';
import { HIGHLIGHT_MS, formatValue, initialDebug, nodeDebugClass, reduceDebug, runDebugField, toggleBreakpoint, toggleProbe,
  wireLabel, frameWhere } from './highlight';

const P = '/p/main.lfp';

describe('debug view', () => {
  it('tracks a run: wire values stay after it ends and clear when the next run starts', () => {
    let s = { ...initialDebug(), highlight: true };
    s = reduceDebug(s, { t: 'started', runId: 'r1' }, 0);
    s = reduceDebug(s, { runId: 'r1', t: 'node', program: P, path: '', nodeId: 'n1', phase: 'start' }, 1);
    expect(nodeDebugClass(s, P, '', 'n1')).toBe('dbg-running');
    s = reduceDebug(s, { runId: 'r1', t: 'wire', program: P, path: '', wireId: 'w1', value: 2 }, 5);
    s = reduceDebug(s, { runId: 'r1', t: 'node', program: P, path: '', nodeId: 'n1', phase: 'done' }, 6);
    expect(nodeDebugClass(s, P, '', 'n1')).toBe('');
    s = reduceDebug(s, { runId: 'r1', t: 'paused', program: P, path: '', nodeId: 'n2' }, 7);
    expect(s.engine).toBe('paused');
    expect(nodeDebugClass(s, P, '', 'n2')).toBe('dbg-paused');
    s = reduceDebug(s, { runId: 'other', t: 'wire', program: P, path: '', wireId: 'w9', value: 1 }, 8);
    s = reduceDebug(s, { t: 'finished', runId: 'r1', result: { status: 'ok', durationMs: 1 }, indicators: {} }, 9);
    expect(s.engine).toBe('idle');
    expect(s.wires).toEqual({ [`${P}#/w1`]: { value: 2, at: 5, seq: 1 } });
    s = reduceDebug(s, { t: 'started', runId: 'r2' }, 10);
    expect(s.wires).toEqual({});
  });

  it('numbers probes, rings breakpoints and builds the run request field', () => {
    let s = initialDebug();
    expect(runDebugField(s)).toBeUndefined();
    s = toggleProbe(s, P, '', 'w1', 'a → Add');
    s = toggleProbe(s, P, 'L/f0', 'w2', 'Add → border');
    s = toggleBreakpoint(s, `${P}#/n1`);
    expect(s.probes.map((p) => p.n)).toEqual([1, 2]);
    expect(nodeDebugClass(s, P, '', 'n1')).toBe('dbg-break');
    expect(runDebugField({ ...s, highlight: true }, true)).toEqual({
      highlightMs: HIGHLIGHT_MS, breakpoints: [`${P}#/n1`], probes: [`${P}#/w1`, `${P}#L/f0/w2`], startPaused: true });
    s = toggleProbe(s, P, '', 'w1', '');
    expect(s.probes.map((p) => p.n)).toEqual([2]);
  });

  it('formats values and labels wires', () => {
    expect(formatValue(1 / 3)).toBe('0.333333');
    expect(formatValue([1, 2, 3])).toBe('[3] 1, 2, 3');
    expect(formatValue({ status: true, code: 42, source: 'Read (n3)' })).toBe('Error 42: Read (n3)');
    expect(formatValue('x'.repeat(80)).length).toBe(48);
    const doc = new ProgramBuilder().control('a').node('add', 'num.add').wire('a.value', 'add.a', 'w1').doc;
    expect(wireLabel(doc, '', 'w1', (k) => (k === 'num.add' ? 'Add' : undefined))).toBe('a → Add');
  });

  it('names structure border ends for people, not by internal ids', () => {
    const doc = newProgram('P');
    doc.panel.items.push({ id: 'lim', kind: 'numeric', role: 'control', label: 'Limit', showLabel: true, x: 0, y: 0, w: 80, h: 24, type: { k: 'f64' }, value: 0, props: {} });
    doc.diagram.nodes.push(
      { id: 't', kind: 'terminal', x: 0, y: 0, config: { item: 'lim' } },
      { id: 'L', kind: 'loop.while', x: 100, y: 0, config: { tunnels: [{ id: 't1', dir: 'in', mode: 'value' }], shifts: [{ id: 's1', type: { k: 'f64' } }], stopWhen: 'true' },
        frames: [{ id: 'f0', diagram: { nodes: [{ id: 'inc', kind: 'num.inc', x: 0, y: 0, config: {} }, { id: 'gt', kind: 'cmp.gt', x: 0, y: 0, config: {} }], wires: [
          { id: 'w1', from: { node: '@in', port: 'sr:s1' }, to: { node: 'inc', port: 'x' } },
          { id: 'w2', from: { node: '@in', port: 'tun:t1' }, to: { node: 'gt', port: 'b' } },
          { id: 'w3', from: { node: '@in', port: 'i' }, to: { node: 'gt', port: 'a' } },
          { id: 'w4', from: { node: 'gt', port: 'value' }, to: { node: '@out', port: 'stop' } },
        ], notes: [] } }] },
    );
    doc.diagram.wires.push({ id: 'w1', from: { node: 't', port: 'value' }, to: { node: 'L', port: 'tun:t1' } });
    const title = (k: string) => ({ 'num.inc': 'Increment', 'cmp.gt': 'Greater?' } as Record<string, string>)[k];
    expect(wireLabel(doc, 'L/f0', 'w1', title)).toBe('While Loop shift register → Increment');
    expect(wireLabel(doc, 'L/f0', 'w2', title)).toBe('Limit → Greater?');
    expect(wireLabel(doc, 'L/f0', 'w3', title)).toBe('While Loop iteration → Greater?');
    expect(wireLabel(doc, 'L/f0', 'w4', title)).toBe('Greater? → While Loop stop');
    expect(wireLabel(doc, 'L/f0', 'w1', title)).not.toMatch(/sr:|border/);
    expect(frameWhere(doc, 'L/f0')).toBe('While Loop');
    expect(frameWhere(doc, '')).toBe('');
  });
});
