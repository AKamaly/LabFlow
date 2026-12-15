import { afterEach, describe, expect, it } from 'vitest';
import { newProgram } from '../../shared/model/schema';
import { DocStore } from '../../shared/store/doc-store';
import type { CompileSummary } from '../../shared/ipc';
import { applyOps, useMirror } from '../store/mirror';
import { indicatorValue, runState, nextRunAction } from './run-state';

const good: CompileSummary = { ok: true, graph: null, coercions: [] };
const bad: CompileSummary = { ok: false, coercions: [],
  errors: [{ code: 'unwired-required', program: 'untitled:doc1', frame: '', nodeId: 'add', message: 'Add: input b needs a wire.' }] };

describe('runState', () => {
  it('a compile error gives broken', () => {
    expect(runState(bad, 'idle')).toBe('broken');
  });
  it('no compile yet is broken, a clean compile is ready', () => {
    expect(runState(null, 'idle')).toBe('broken');
    expect(runState(good, 'idle')).toBe('ready');
  });
  it('the engine state wins while a run is going', () => {
    expect(runState(good, 'running')).toBe('running');
    expect(runState(bad, 'running')).toBe('running');
    expect(runState(good, 'paused')).toBe('paused');
  });
});

describe('Run Continuously', () => {
  it('reruns on ok until Abort, and stops on anything else', () => {
    expect(nextRunAction({ continuous: true, abortRequested: false }, 'ok')).toBe('rerun');
    expect(nextRunAction({ continuous: true, abortRequested: true }, 'ok')).toBe('stop');
    expect(nextRunAction({ continuous: true, abortRequested: false }, 'error')).toBe('stop');
    expect(nextRunAction({ continuous: false, abortRequested: false }, 'ok')).toBe('stop');
  });
});

describe('indicator values', () => {
  it('a chart batch keeps every point in order; other values replace', () => {
    expect(indicatorValue({ append: [1, 2, 3] })).toEqual({ value: { append: [1, 2, 3] }, last: 3 });
    expect(indicatorValue(5)).toEqual({ value: 5, last: 5 });
  });
});

describe('edits while running', () => {
  const g = globalThis as unknown as { window?: unknown };
  afterEach(() => {
    delete g.window;
  });
  it('the renderer shows "Stop the run to edit this program." from the OpError', async () => {
    const store = new DocStore();
    const docId = store.open(newProgram('A'), null);
    store.setLocked(docId, true);
    g.window = { lf: { doc: { apply: async (id: string, ops: never[], label: string) => {
      try {
        store.apply(id, ops, { label, source: 'user' });
        return { ok: true, value: undefined };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    } } } };
    const ok = await applyOps(docId, [{ op: 'setMeta', name: 'B' }], 'Rename');
    expect(ok).toBe(false);
    expect(useMirror.getState().toasts.map((t) => t.text)).toContain('Stop the run to edit this program.');
  });
});
