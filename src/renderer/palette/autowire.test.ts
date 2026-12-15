import { describe, expect, it } from 'vitest';
import { autoWire } from './autowire';
import type { ResolvedPort } from '../../engine/registry';

const p = (id: string, k: 'f64' | 'string' | 'bool' | 'i32'): ResolvedPort => ({ id, label: id, type: { k }, optional: false });

describe('autoWire', () => {
  it('wires a selected output into the first assignable input', () => {
    const w = autoWire('n9', [p('label', 'string'), p('x', 'f64'), p('y', 'f64')], [p('out', 'f64')],
      { node: 'n1', port: 'value', dir: 'out', type: { k: 'f64' } }, 'w1');
    expect(w).toEqual({ id: 'w1', from: { node: 'n1', port: 'value' }, to: { node: 'n9', port: 'x' } });
  });
  it('widens an integer into a number input', () => {
    const w = autoWire('n9', [p('x', 'f64')], [], { node: 'n1', port: 'o', dir: 'out', type: { k: 'i32' } }, 'w1');
    expect(w?.to.port).toBe('x');
  });
  it('wires the first assignable output into a selected input', () => {
    const w = autoWire('n9', [], [p('err', 'bool'), p('r', 'f64')], { node: 'n2', port: 'a', dir: 'in', type: { k: 'f64' } }, 'w2');
    expect(w).toEqual({ id: 'w2', from: { node: 'n9', port: 'r' }, to: { node: 'n2', port: 'a' } });
  });
  it('returns null when nothing fits', () => {
    expect(autoWire('n9', [p('s', 'string')], [], { node: 'n1', port: 'o', dir: 'out', type: { k: 'f64' } }, 'w')).toBeNull();
  });
});
