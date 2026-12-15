import { describe, expect, it } from 'vitest';
import { aliasProblem, suggestAlias } from './InstrumentsWindow';
import { framePathSteps } from './find-jump';

describe('Instruments window helpers', () => {
  it('suggests an alias from the model field of an IDN reply', () => {
    expect(suggestAlias('KEYSIGHT TECHNOLOGIES,34461A,MY5,A.03')).toBe('34461A');
    expect(suggestAlias('LabFlow,SIM-DMM,0,1.0')).toBe('SIM-DMM');
    expect(suggestAlias('garbage')).toBe('');
  });
  it('rejects an empty or duplicate alias', () => {
    expect(aliasProblem(' ', [])).toBe('Type an alias.');
    expect(aliasProblem('dmm', [{ alias: 'dmm' }])).toBe('The alias "dmm" is already used.');
    expect(aliasProblem('psu', [{ alias: 'dmm' }])).toBe('');
  });
});

describe('framePathSteps', () => {
  it('splits a nested frame path into structure and frame pairs', () => {
    expect(framePathSteps('')).toEqual([]);
    expect(framePathSteps('n1/f0/n2/f1')).toEqual([['n1', 'f0'], ['n2', 'f1']]);
  });
});
