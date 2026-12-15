import { describe, expect, it } from 'vitest';
import { openProgramWindows, windowsPlan, windowTitle } from './windows';

describe('Classic windows (renderer side)', () => {
  it('opens a panel window and a diagram window per program', () => {
    const opened: string[] = [];
    const r = openProgramWindows('d7', (name) => {
      opened.push(name);
      return { name };
    });
    expect(opened).toEqual(['lf-classic:panel:d7', 'lf-classic:diagram:d7']);
    expect(r.panel).toEqual({ name: 'lf-classic:panel:d7' });
  });

  it('plans windows for new tabs and closes them for gone tabs or the LabFlow layout', () => {
    expect(windowsPlan(true, ['a', 'b'], ['a', 'x'])).toEqual({ open: ['b'], close: ['x'] });
    expect(windowsPlan(false, ['a'], ['a'])).toEqual({ open: [], close: ['a'] });
  });

  it('titles windows by program and surface, with a star when unsaved', () => {
    expect(windowTitle('Ramp', 'panel', false)).toBe('Ramp Panel');
    expect(windowTitle('Ramp', 'diagram', true)).toBe('Ramp Diagram *');
  });
});
