// I21: the run store carries the debug field, routes engine events to the debug store, and steps.
import { beforeEach, describe, expect, it } from 'vitest';
import type { EngineRequest } from '../../engine/contracts';
import type { RunStartOptions } from '../../shared/ipc';
import { useMirror } from '../store/mirror';
import { useDebug } from './debug-store';
import { initialDebug } from './highlight';
import { onEngineEvent, startRun, stepRun, togglePause, useRun } from './run-store';

const starts: { docId: string; opts?: RunStartOptions }[] = [];
const sent: EngineRequest[] = [];

beforeEach(() => {
  starts.length = 0;
  sent.length = 0;
  (globalThis as unknown as { window: unknown }).window = {
    lf: {
      run: { start: async (docId: string, _c: unknown, opts?: RunStartOptions) => {
        starts.push({ docId, opts });
        return { ok: true, value: { runId: opts?.runId ?? 'x', root: '/p/a.lfp' } };
      } },
      engine: { send: async (r: EngineRequest) => (sent.push(r), { ok: true, value: undefined }) },
    },
  };
  useRun.setState({ byDoc: {}, runToDoc: {}, controls: {}, dialogs: [], log: [] });
  useDebug.setState({ ...initialDebug() });
  useDebug.getState().setSink((r) => sent.push(r));
  useMirror.setState((s) => ({ compile: { ...s.compile, d1: { ok: true, graph: null, coercions: [] } }, paths: { ...s.paths, d1: '/p/a.lfp' } }));
});

describe('run store debugging (I21)', () => {
  it('a plain run sends no debug field; with Highlight Flow on it does', async () => {
    await startRun('d1');
    expect(starts[0].opts?.debug).toBeUndefined();
    const runId = starts[0].opts!.runId!;
    onEngineEvent({ t: 'finished', runId, indicators: {}, result: { status: 'ok', durationMs: 1 } });
    useDebug.getState().toggleHighlight();
    await startRun('d1');
    expect(starts[1].opts?.debug).toMatchObject({ highlightMs: expect.any(Number), breakpoints: [], probes: [] });
  });

  it('Step with nothing running starts the run paused; engine events reach the debug store', async () => {
    await stepRun('d1', 'over');
    expect(starts[0].opts?.debug).toMatchObject({ startPaused: true });
    const runId = starts[0].opts!.runId!;
    onEngineEvent({ t: 'started', runId });
    onEngineEvent({ runId, t: 'paused', program: '/p/a.lfp', path: '', nodeId: 'n1' });
    expect(useDebug.getState().engine).toBe('paused');
    expect(useDebug.getState().paused).toEqual({ program: '/p/a.lfp', path: '', nodeId: 'n1' });
    await stepRun('d1', 'over');
    expect(sent).toContainEqual({ t: 'step', runId, kind: 'over' });
    togglePause('d1');   // running again after the step: Pause asks the engine to pause
    expect(sent).toContainEqual({ t: 'pause', runId });
  });

  it('Pause on a plain run says how to make a run pausable', async () => {
    await startRun('d1');
    let toast = '';
    const orig = useMirror.getState().toast;
    useMirror.setState({ toast: (t: string) => { toast = t; } } as never);
    togglePause('d1');
    useMirror.setState({ toast: orig } as never);
    expect(toast).toMatch(/Highlight Flow, a breakpoint or a probe/);
    expect(sent.filter((r) => r.t === 'pause')).toEqual([]);
  });

  it('Run before the first compile result compiles now and runs, instead of refusing (e2efix)', async () => {
    const compiled: string[] = [];
    (window as unknown as { lf: Record<string, unknown> }).lf.doc = {
      compile: async (docId: string) => (compiled.push(docId), { ok: true, graph: null, coercions: [] }),
    };
    useMirror.setState((s) => {
      const { d1: _gone, ...compile } = s.compile;
      return { compile };
    });
    await startRun('d1');
    expect(compiled).toEqual(['d1']);
    expect(starts).toHaveLength(1);
    expect(useMirror.getState().compile.d1).toMatchObject({ ok: true });
  });
});
