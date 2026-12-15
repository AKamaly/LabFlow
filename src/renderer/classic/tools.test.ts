import { describe, expect, it } from 'vitest';
import { autoTool, effectiveTool, nextLedToken, splitFlowId, zoneOf, type Closest } from './tools';

/** A fake element inside the given classes (innermost first). */
function el(...classes: string[]): Closest {
  return {
    closest: (sel: string) => sel.split(',').map((s) => s.trim()).some((s) =>
      s.startsWith('.') ? classes.includes(s.slice(1)) : s.startsWith('[') ? classes.includes(s) : false) || null,
  };
}

describe('Classic tools', () => {
  it('picks the tool from what is under the pointer', () => {
    expect(autoTool(zoneOf(el('react-flow__handle', 'react-flow__node')))).toBe('wire');
    expect(autoTool(zoneOf(el('lf-item-body', 'lf-item')))).toBe('operate');
    expect(autoTool(zoneOf(el('lf-item-label', 'lf-item')))).toBe('text');
    expect(autoTool(zoneOf(el('lf-node-box', 'react-flow__node')))).toBe('select');
    expect(autoTool(zoneOf(el('react-flow__pane')))).toBe('select');
    expect(zoneOf(el('react-flow__edge'))).toBe('wire');
    expect(zoneOf(null)).toBe('none');
  });

  it('a fixed tool wins when automatic selection is off', () => {
    expect(effectiveTool(false, 'scroll', 'port')).toBe('scroll');
    expect(effectiveTool(true, 'scroll', 'port')).toBe('wire');
  });

  it('splits flow ids whose frame holds slashes', () => {
    expect(splitFlowId('n3')).toEqual({ frame: '', id: 'n3' });
    expect(splitFlowId('L/f0/C/f1/w2')).toEqual({ frame: 'L/f0/C/f1', id: 'w2' });
  });

  it('cycles LED colours through our tokens', () => {
    expect([undefined, 'ok', 'bad', 'accent'].map(nextLedToken)).toEqual(['ok', 'bad', 'accent', 'ok']);
  });
});
