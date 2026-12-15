// e2efix: Settings is one sheet in both layouts. classicCommand must leave app.settings to the shell's runCommand,
// which opens SettingsSheet (Layout and the LabVIEW bridge); taking it first hid the bridge section.
import { describe, expect, it } from 'vitest';
import { classicCommand } from './commands';
import { useClassic } from './store';

describe('classicCommand', () => {
  it('leaves app.settings to the shell in both layouts', () => {
    for (const layout of ['labflow', 'classic'] as const) {
      useClassic.setState({ layout, focused: null });
      expect(classicCommand('app.settings')).toBe(false);
    }
  });
});
