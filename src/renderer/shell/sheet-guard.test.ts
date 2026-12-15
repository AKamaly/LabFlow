// C1: a Class or Type editor sheet with unsaved edits asks Save / Don't Save / Cancel before it is replaced or
// closed by anything but its own buttons, and before the window closes or the app quits.
import { beforeEach, describe, expect, it } from 'vitest';
import { closeDirtySheets, openSheet, setSheetEdit, useShellUi } from './shell-ui';

let saves = 0;
let saveOk = true;
const answer = (button: string) => {
  const p = useShellUi.getState().prompt;
  if (!p) throw new Error('no prompt');
  p.resolve({ button, text: '' });
};
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  saves = 0;
  saveOk = true;
  useShellUi.getState().set({ classFile: '/p/A.lfclass', typedef: null, sheetEdits: {}, prompt: null });
  setSheetEdit('class', { name: 'A.lfclass', save: async () => (saves++, saveOk) });
});

describe('dirty class sheet (C1)', () => {
  it('switching to another class asks first; Cancel keeps the dirty sheet', async () => {
    const p = openSheet({ classFile: '/p/B.lfclass' });
    await tick();
    expect(useShellUi.getState().prompt?.title).toContain('A.lfclass');
    answer('cancel');
    expect(await p).toBe(false);
    expect(useShellUi.getState().classFile).toBe('/p/A.lfclass');
  });

  it('Save saves, then switches; a failed save stays', async () => {
    saveOk = false;
    let p = openSheet({ classFile: '/p/B.lfclass' });
    await tick();
    answer('save');
    expect(await p).toBe(false);
    expect(useShellUi.getState().classFile).toBe('/p/A.lfclass');
    saveOk = true;
    p = openSheet({ classFile: '/p/B.lfclass' });
    await tick();
    answer('save');
    expect(await p).toBe(true);
    expect(saves).toBe(2);
    expect(useShellUi.getState().classFile).toBe('/p/B.lfclass');
    expect(useShellUi.getState().sheetEdits).toEqual({});
  });

  it('a clean sheet switches without asking', async () => {
    setSheetEdit('class', null);
    expect(await openSheet({ classFile: '/p/B.lfclass' })).toBe(true);
    expect(useShellUi.getState().prompt).toBeNull();
  });

  it('closing the window: Don\'t Save closes the sheet; Cancel stops the close', async () => {
    let p = closeDirtySheets();
    await tick();
    answer('cancel');
    expect(await p).toBe(false);
    p = closeDirtySheets();
    await tick();
    answer('discard');
    expect(await p).toBe(true);
    expect(saves).toBe(0);
    expect(useShellUi.getState().classFile).toBeNull();
    expect(await closeDirtySheets()).toBe(true);
  });
});
