// What a screen reader hears for nodes, ports, wires, selections and run state; the panel's Tab order;
// the canvas keys listed in Help > Keyboard Shortcuts; the reduced-motion switch.
import { describe, expect, it } from 'vitest';
import type { PanelItem } from '../../shared/model/types';
import { readingOrder } from '../panel/layout';
import { canvasShortcutRows } from '../shell/canvas-shortcuts';
import { runAnnouncement } from '../shell/run-announce';
import { motionMs, prefersReducedMotion } from '../theme/motion';
import { a11yNodeId, nodeName, portName, selectionAnnouncement, shortName, wireName } from './a11y';

const port = (label: string, typeLabel: string) => ({ id: label, label, typeLabel, wireClass: 'number' as const });

describe('accessible names', () => {
  it('a node says its title, its ports with types, and its errors', () => {
    const name = nodeName({ type: 'lfNode', title: 'Add', inputs: [port('a', 'number'), port('b', 'number')], outputs: [port('a + b', 'number')], errors: [] });
    expect(name).toBe('Add. Inputs: a, number, b, number. Outputs: a + b, number');
    const bad = nodeName({ type: 'lfNode', title: 'Add', label: 'Total', inputs: [], outputs: [], errors: ['a is not wired'] });
    expect(bad).toBe('Total (Add). 1 error: a is not wired');
  });

  it('terminals, constants and structures', () => {
    expect(nodeName({ type: 'lfTerminal', itemLabel: 'Numeric', typeLabel: 'number', role: 'control', errors: [] })).toBe('Numeric control. number');
    expect(shortName({ type: 'lfTerminal', itemLabel: 'Sum', typeLabel: 'number', role: 'indicator', errors: [] })).toBe('Sum indicator');
    expect(nodeName({ type: 'lfConst', valueText: '5', typeLabel: 'number', errors: [] })).toBe('Constant 5. number');
    expect(shortName({ type: 'lfConst', valueText: '', typeLabel: 'text', errors: [] })).toBe('Constant, empty');
    expect(shortName({ type: 'lfStructure', kind: 'loop.while', errors: [] })).toBe('While Loop');
    expect(shortName({ type: 'lfStructure', kind: 'case', frameLabel: 'True', errors: [] })).toBe('Case, frame True');
  });

  it('ports, wires and ids', () => {
    expect(portName({ label: 'x', typeLabel: '' })).toBe('x');
    expect(wireName('Numeric control', 'value', 'Add', 'a')).toBe('Wire from Numeric control, value to Add, a');
    expect(a11yNodeId('doc 1', 'L/f0/n2')).toBe('lfn-doc_1-L_f0_n2');
  });

  it('selection announcements', () => {
    expect(selectionAnnouncement(['Add'], 0)).toBe('Selected Add.');
    expect(selectionAnnouncement(['Add', 'Sum indicator'], 1)).toBe('3 items selected.');
    expect(selectionAnnouncement([], 1)).toBe('1 item selected.');
    expect(selectionAnnouncement([], 0)).toBe('Selection cleared.');
  });
});

describe('run state announcements', () => {
  it('says start, pause, stop, error and abort once each', () => {
    expect(runAnnouncement({ busy: false }, { busy: true })).toBe('Program running.');
    expect(runAnnouncement({ busy: true }, { busy: true, paused: true })).toBe('Program paused.');
    expect(runAnnouncement({ busy: true, paused: true }, { busy: true })).toBe('Program running.');
    expect(runAnnouncement({ busy: true }, { busy: false, last: 'ok' })).toBe('Program stopped.');
    expect(runAnnouncement({ busy: true }, { busy: false, last: 'error' })).toBe('Program stopped with an error. See the Errors list.');
    expect(runAnnouncement({ busy: true }, { busy: false, last: 'aborted' })).toBe('Program aborted.');
    expect(runAnnouncement({ busy: false }, { busy: false, last: 'ok' })).toBe('');
    expect(runAnnouncement({ busy: true }, { busy: true })).toBe('');
  });
});

describe('panel reading order', () => {
  const item = (id: string, x: number, y: number, props: Record<string, unknown> = {}): PanelItem =>
    ({ id, kind: 'numeric', role: 'control', label: id, x, y, w: 100, h: 40, type: { k: 'f64' }, value: 0, showLabel: true, props } as PanelItem);

  it('reads rows top to bottom, left to right, whatever the drawing order', () => {
    const items = [item('c', 0, 200, { z: 2 }), item('b', 300, 4), item('a', 0, 0, { z: 5 })];
    expect(readingOrder(items).map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });

  it('a tab control is followed by its contents', () => {
    const tab = { ...item('tab', 0, 100), kind: 'tab', w: 400, h: 300 } as PanelItem;
    const inner = item('in', 20, 160, { parent: 'tab', page: 0 });
    const below = item('below', 0, 500);
    const right = item('right', 500, 100);
    expect(readingOrder([below, inner, right, tab]).map((p) => p.id)).toEqual(['tab', 'in', 'right', 'below']);
  });
});

describe('canvas keys in Help > Keyboard Shortcuts', () => {
  it('lists the diagram and panel keys', () => {
    const rows = canvasShortcutRows();
    const diagram = rows.filter((r) => r.menu === 'Diagram canvas').map((r) => r.accelerator);
    expect(diagram).toEqual(expect.arrayContaining(['Tab', 'Arrow keys', 'Shift+Arrow keys', 'W', 'Enter', 'F2', 'Escape', 'Delete']));
    expect(rows.some((r) => r.menu === 'Panel canvas' && r.accelerator === 'Arrow keys')).toBe(true);
    for (const r of rows) expect(r.label).not.toMatch(/\u2014/);
  });
});

describe('reduced motion', () => {
  const win = (matches: boolean) => ({ matchMedia: () => ({ matches }) });
  it('follows the media query', () => {
    expect(prefersReducedMotion(win(true))).toBe(true);
    expect(prefersReducedMotion(win(false))).toBe(false);
    expect(prefersReducedMotion(undefined)).toBe(false);
    expect(motionMs(160, win(true))).toBe(0);
    expect(motionMs(160, win(false))).toBe(160);
  });
});
