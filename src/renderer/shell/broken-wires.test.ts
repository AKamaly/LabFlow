// I3: Remove Broken Wires deletes only this program's broken wires, never a caller wire with a subprogram's id.
import { describe, expect, it, vi } from 'vitest';
vi.mock('./Overlays', () => ({ openDataLog: () => undefined, openGitPanel: () => undefined, gitDir: () => null }));
import type { CompileSummary } from '../../shared/ipc';
import { brokenWireOps } from './commands';

const err = (program: string, frame: string, wireId: string) => ({ program, frame, wireId, message: 'Broken.', code: 'type' }) as never;

describe('brokenWireOps', () => {
  it('ignores a subprogram\'s broken w1 and removes the caller\'s own, deepest frame first', () => {
    const summary: CompileSummary = { ok: false, coercions: [], errors: [
      err('/p/sub.lfp', '', 'w1'), err('/p/main.lfp', '', 'w3'), err('/p/main.lfp', 'n2/f1', 'w1'),
    ] };
    expect(brokenWireOps(summary, 'd1', '/p/main.lfp')).toEqual([
      { op: 'deleteItems', frame: 'n2/f1', ids: ['w1'] }, { op: 'deleteItems', frame: '', ids: ['w3'] },
    ]);
  });
  it('nothing to remove when only a subprogram is broken', () => {
    expect(brokenWireOps({ ok: false, coercions: [], errors: [err('/p/sub.lfp', '', 'w1')] }, 'd1', '/p/main.lfp')).toEqual([]);
  });
});
