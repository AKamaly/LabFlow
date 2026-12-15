// Dialog nodes. Each one asks the renderer through the run's UiBridge and waits for the answer, so a
// dialog pauses only its own branch. Abort ends the run even while a dialog is open.
import { z } from 'zod';
import type { NodeDef, NodeRegistry } from '../registry';

const S = { k: 'string' } as const;
const B = { k: 'bool' } as const;
const P = { k: 'path' } as const;

const message: NodeDef = {
  kind: 'dlg.message', title: 'Show Message', category: 'Dialogs', aliases: ['message', 'alert', 'popup', 'notify', 'one button dialog'],
  glyph: 'msg', effects: 'ui',
  inputs: [{ id: 'text', label: 'text', type: S }],
  outputs: [],
  doc: 'Shows a message with an OK button and waits until the user closes it. Use it to tell the operator what to do next.',
  evaluate: async (i, ctx) => {
    await ctx.ui.dialog('message', String(i.text ?? ''), {});
    return {};
  },
};

const confirm: NodeDef = {
  kind: 'dlg.confirm', title: 'Ask Yes or No', category: 'Dialogs', aliases: ['confirm', 'yes no', 'question', 'two button dialog'],
  glyph: 'y/n', effects: 'ui',
  inputs: [
    { id: 'text', label: 'question', type: S },
    { id: 'yes', label: 'yes button', type: S, optional: true, default: 'Yes' },
    { id: 'no', label: 'no button', type: S, optional: true, default: 'No' },
  ],
  outputs: [{ id: 'value', label: 'yes', type: B }],
  doc: 'Asks a question with two buttons and outputs true when the user picks the first one. Name the buttons after the actions they take.',
  evaluate: async (i, ctx) => {
    const r = await ctx.ui.dialog('confirm', String(i.text ?? ''), { yes: String(i.yes ?? 'Yes'), no: String(i.no ?? 'No') });
    return { value: r === true };
  },
};

const prompt: NodeDef = {
  kind: 'dlg.prompt', title: 'Ask for Text', category: 'Dialogs', aliases: ['prompt', 'input box', 'ask', 'enter text', 'operator input'],
  glyph: 'ask', effects: 'ui',
  inputs: [
    { id: 'text', label: 'question', type: S },
    { id: 'default', label: 'default', type: S, optional: true, default: '' },
  ],
  outputs: [{ id: 'value', label: 'text', type: S }, { id: 'cancelled', label: 'cancelled', type: B }],
  doc: 'Asks the user to type a value, such as a serial number. When the user cancels, it outputs the default and cancelled is true.',
  evaluate: async (i, ctx) => {
    const def = String(i.default ?? '');
    const r = await ctx.ui.dialog('prompt', String(i.text ?? ''), { default: def });
    return typeof r === 'string' ? { value: r, cancelled: false } : { value: def, cancelled: true };
  },
};

const file: NodeDef<{ mode: 'open' | 'save' | 'folder' }> = {
  kind: 'dlg.file', title: 'Choose File', category: 'Dialogs', aliases: ['file dialog', 'browse', 'pick file', 'choose folder', 'save as'],
  glyph: 'file', effects: 'ui',
  inputs: [{ id: 'text', label: 'title', type: S, optional: true, default: '' }],
  outputs: [{ id: 'path', label: 'path', type: P }, { id: 'cancelled', label: 'cancelled', type: B }],
  config: z.object({ mode: z.enum(['open', 'save', 'folder']).default('open') }),
  doc: 'Lets the user choose a file to open, a file name to save to, or a folder. When the user cancels, the path is empty and cancelled is true.',
  evaluate: async (i, ctx, cfg) => {
    const r = await ctx.ui.dialog('file', String(i.text ?? ''), { mode: cfg.mode });
    return typeof r === 'string' && r ? { path: r, cancelled: false } : { path: '', cancelled: true };
  },
};

export function registerDialogs(reg: NodeRegistry): void {
  for (const d of [message, confirm, prompt, file]) reg.register(d as NodeDef);
}
