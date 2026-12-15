import { describe, expect, it } from 'vitest';
import { claimSingleInstance, focusWindow } from './single-instance';

const fakeApp = (locked: boolean) => {
  const listeners: ((...args: unknown[]) => void)[] = [];
  const a = { quits: 0, requestSingleInstanceLock: () => locked, on: (_e: string, l: (...args: unknown[]) => void) => listeners.push(l), quit: () => { a.quits++; },
    fire: (...args: unknown[]) => listeners.forEach((l) => l(...args)) };
  return a;
};

describe('single instance', () => {
  it('a second LabFlow quits at once', () => {
    const a = fakeApp(false);
    expect(claimSingleInstance(a, () => {})).toBe(false);
    expect(a.quits).toBe(1);
  });

  it('the first one keeps running and comes to the front when another starts', () => {
    const a = fakeApp(true);
    let focused = 0;
    expect(claimSingleInstance(a, () => { focused++; })).toBe(true);
    a.fire();
    expect(focused).toBe(1);
    expect(a.quits).toBe(0);
  });

  it("hands the second launch's command line and folder to the first (a file opened from Explorer)", () => {
    const a = fakeApp(true);
    const got: [string[], string][] = [];
    claimSingleInstance(a, (argv, cwd) => got.push([argv, cwd]));
    a.fire({}, ['C:\\LabFlow\\LabFlow.exe', 'C:\\p\\a.lfp'], 'C:\\p', {});
    a.fire({});
    expect(got).toEqual([[['C:\\LabFlow\\LabFlow.exe', 'C:\\p\\a.lfp'], 'C:\\p'], [[], '']]);
  });

  it('focusWindow restores a minimised window', () => {
    const calls: string[] = [];
    focusWindow({ isDestroyed: () => false, isMinimized: () => true, restore: () => calls.push('restore'), show: () => calls.push('show'), focus: () => calls.push('focus') });
    expect(calls).toEqual(['restore', 'show', 'focus']);
    focusWindow(null);
  });
});
