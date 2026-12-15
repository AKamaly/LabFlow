import { describe, expect, it } from 'vitest';
import { makeVariant } from '../../shared/types/variant';
import { run } from './test-helpers';

const wave = { t0: 1000, dt: 0.001, y: [1, 2, 3] };

describe('waveform nodes', () => {
  it('Build Waveform makes a waveform from parts and replaces only the wired parts', () => {
    expect(run('wfm.build', { t0: 5, dt: 0.5, y: [1, 2] })).toEqual({ waveform: { t0: 5, dt: 0.5, y: [1, 2] } });
    expect(run('wfm.build', {})).toEqual({ waveform: { t0: 0, dt: 1, y: [] } });
    expect(run('wfm.build', { waveform: wave, y: [9] })).toEqual({ waveform: { t0: 1000, dt: 0.001, y: [9] } });
    expect(() => run('wfm.build', { dt: 0 })).toThrow(/dt must be a positive/);
  });
  it('Get Waveform Components gives t0, dt, Y and the attribute names', () => {
    const { waveform } = run('wfm.setAttr', { waveform: wave, name: 'unit', value: makeVariant({ k: 'string' }, 'V') });
    expect(run('wfm.components', { waveform })).toEqual({ t0: 1000, dt: 0.001, y: [1, 2, 3], names: ['unit'] });
  });
  it('attributes round trip with their type and never change the input waveform', () => {
    const a = run('wfm.setAttr', { waveform: wave, name: 'channel', value: makeVariant({ k: 'string' }, 'ai0') });
    expect(a.replaced).toBe(false);
    expect(wave).toEqual({ t0: 1000, dt: 0.001, y: [1, 2, 3] });
    const b = run('wfm.setAttr', { waveform: a.waveform, name: 'gain', value: makeVariant({ k: 'f64' }, 2.5) });
    const c = run('wfm.setAttr', { waveform: b.waveform, name: 'channel', value: makeVariant({ k: 'string' }, 'ai1') });
    expect(c.replaced).toBe(true);
    expect(run('wfm.getAttr', { waveform: c.waveform, name: 'channel' })).toMatchObject({ value: 'ai1', found: true, errOut: { status: false } });
    expect(run('wfm.getAttr', { waveform: c.waveform, name: 'gain' }, { type: { k: 'f64' } })).toMatchObject({ value: 2.5, found: true });
    expect(run('wfm.getAttr', { waveform: c.waveform, name: 'missing', default: 'none' })).toMatchObject({ value: 'none', found: false });
    const wrong = run('wfm.getAttr', { waveform: c.waveform, name: 'channel' }, { type: { k: 'f64' } });
    expect(wrong).toMatchObject({ value: 0, found: true, errOut: { status: true, code: 5701 } });
    // Build Waveform keeps attributes of the waveform it starts from.
    expect(run('wfm.build', { waveform: c.waveform, dt: 1 }).waveform.attrs).toHaveProperty('gain');
  });
  it('a __proto__ attribute name is an ordinary key', () => {
    const a = run('wfm.setAttr', { waveform: wave, name: '__proto__', value: makeVariant({ k: 'f64' }, 1) });
    expect(Object.getPrototypeOf(a.waveform.attrs)).toBe(Object.prototype);
    expect(run('wfm.getAttr', { waveform: a.waveform, name: '__proto__' }, { type: { k: 'f64' } })).toMatchObject({ value: 1, found: true });
  });
});
