// I16: a panel item of a kind this build has no renderer for shows a placeholder instead of breaking the window.
import { describe, expect, it } from 'vitest';
import { CONTROL_RENDERERS, rendererFor } from './index';
import { UnknownControl } from './UnknownControl';

describe('rendererFor', () => {
  it('falls back to the placeholder for an unknown kind', () => {
    expect(rendererFor('numeric')).toBe(CONTROL_RENDERERS.numeric);
    expect(rendererFor('hologram')).toBe(UnknownControl);
  });
});
