import { describe, expect, it } from 'vitest';
import type { UiBridge } from '../registry';
import { runAsync, testRegistry } from './test-helpers';

function ui(reply: unknown, seen: unknown[] = []): UiBridge {
  return {
    dialog: async (kind, text, options) => {
      seen.push({ kind, text, options });
      return reply;
    },
    printToPdf: async () => {},
  };
}

describe('dialog nodes', () => {
  it('dlg.message shows the text and waits for OK', async () => {
    const seen: unknown[] = [];
    expect(await runAsync('dlg.message', { text: 'Connect the DUT.' }, {}, { ui: ui(true, seen) })).toEqual({});
    expect(seen).toEqual([{ kind: 'message', text: 'Connect the DUT.', options: {} }]);
  });
  it('dlg.confirm passes the button names and outputs a bool', async () => {
    const seen: unknown[] = [];
    expect(await runAsync('dlg.confirm', { text: 'Apply power?', yes: 'Apply', no: 'Skip' }, {}, { ui: ui(true, seen) }))
      .toEqual({ value: true });
    expect(seen).toEqual([{ kind: 'confirm', text: 'Apply power?', options: { yes: 'Apply', no: 'Skip' } }]);
    expect(await runAsync('dlg.confirm', { text: 'Again?', yes: 'Yes', no: 'No' }, {}, { ui: ui(false) })).toEqual({ value: false });
  });
  it('dlg.prompt outputs the text, or cancelled with the default when the user cancels', async () => {
    expect(await runAsync('dlg.prompt', { text: 'Serial number?', default: 'SN-0' }, {}, { ui: ui('SN-42') }))
      .toEqual({ value: 'SN-42', cancelled: false });
    expect(await runAsync('dlg.prompt', { text: 'Serial number?', default: 'SN-0' }, {}, { ui: ui(null) }))
      .toEqual({ value: 'SN-0', cancelled: true });
  });
  it('dlg.file outputs a path, or cancelled', async () => {
    const seen: unknown[] = [];
    expect(await runAsync('dlg.file', { text: 'Pick a log' }, { mode: 'save' }, { ui: ui('/tmp/a.csv', seen) }))
      .toEqual({ path: '/tmp/a.csv', cancelled: false });
    expect(seen).toEqual([{ kind: 'file', text: 'Pick a log', options: { mode: 'save' } }]);
    expect(await runAsync('dlg.file', {}, {}, { ui: ui(null) })).toEqual({ path: '', cancelled: true });
  });
  it('every dialog node is in the Dialogs category with ui effects', () => {
    for (const k of ['dlg.message', 'dlg.confirm', 'dlg.prompt', 'dlg.file']) {
      const d = testRegistry().get(k)!;
      expect(d.category).toBe('Dialogs');
      expect(d.effects).toBe('ui');
    }
  });
  it('prog.stop is registered in Program', () => {
    expect(testRegistry().get('prog.stop')).toMatchObject({ category: 'Program', effects: 'pure' });
  });
});
