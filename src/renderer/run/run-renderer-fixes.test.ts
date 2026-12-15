// Fix wave (renderer): runs main started lock and clear (I6), charts count their own writes (I7), pause and step act on
// this program's run (I8), and a control the program writes keeps that value (I9).
import { beforeEach, describe, expect, it } from 'vitest';
import type { EngineRequest } from '../../engine/contracts';
import type { RunStartOptions } from '../../shared/ipc';
import { useMirror } from '../store/mirror';
import { useDebug } from './debug-store';
import { initialDebug } from './highlight';
import { adoptRun, docRun, onEngineEvent, startRun, stepRun, togglePause, useRun } from './run-store';

const sent: EngineRequest[] = [];
let n = 0;

beforeEach(() => {
  sent.length = 0;
  (globalThis as unknown as { window: unknown }).window = {
    lf: {
      run: { start: async (_d: string, _c: unknown, opts?: RunStartOptions) => ({ ok: true, value: { runId: opts?.runId ?? `r${++n}`, root: '/p/a.lfp' } }) },
      engine: { send: async (r: EngineRequest) => (sent.push(r), { ok: true, value: undefined }) },
    },
  };
  useRun.setState({ byDoc: {}, runToDoc: {}, controls: {}, dialogs: [], log: [] });
  useDebug.setState({ ...initialDebug() });
  useDebug.getState().setSink((r) => sent.push(r));
  const panel = { items: [{ id: 'knob', role: 'control', kind: 'numeric' }, { id: 'meter', role: 'indicator', kind: 'numeric' }] };
  useMirror.setState((s) => ({
    compile: { ...s.compile, d1: { ok: true, graph: null, coercions: [] }, d2: { ok: true, graph: null, coercions: [] } },
    paths: { ...s.paths, d1: '/p/a.lfp', d2: '/p/b.lfp' },
    docs: { ...s.docs, d1: { panel } as never },
    running: {}, runValues: { d1: { meter: 41 } },
  }));
});

describe('run main started (I6)', () => {
  it('locks the editors and clears the last run values', () => {
    adoptRun('d1', 'ra', '/p/a.lfp');
    expect(useMirror.getState().running['d1']).toBe(true);
    expect(useMirror.getState().runValues['d1']).toEqual({});
    expect(docRun('d1').engine).toBe('running');
  });
});

describe('per-item ticks (I7) and engine writes to controls (I9)', () => {
  it('counts writes per item, keeps them after the run, and stores a written control value', async () => {
    await startRun('d1');
    const runId = docRun('d1').runId!;
    const ind = (itemId: string, value: unknown) =>
      onEngineEvent({ t: 'indicator', runId, program: '/p/a.lfp', callPath: '', itemId, value } as never);
    ind('meter', 1);
    ind('meter', 1);
    ind('knob', 7);
    expect(docRun('d1').ticks).toEqual({ meter: 2, knob: 1 });
    expect(useRun.getState().controls['d1']).toEqual({ knob: 7 });
    onEngineEvent({ t: 'finished', runId, indicators: {}, result: { status: 'ok', durationMs: 1 } });
    expect(docRun('d1').ticks).toEqual({ meter: 2, knob: 1 });
    expect(docRun('d1').lastRunId).toBe(runId);
  });
});

describe('two runs (I8)', () => {
  it('Pause and Step act on this program\'s run, not the run the debug view follows', async () => {
    useDebug.getState().toggleHighlight();
    await startRun('d1');
    const r1 = docRun('d1').runId!;
    onEngineEvent({ t: 'started', runId: r1 } as never);
    onEngineEvent({ t: 'paused', runId: r1, program: '/p/a.lfp', path: '', nodeId: 'n1' } as never);
    await startRun('d2');
    const r2 = docRun('d2').runId!;
    onEngineEvent({ t: 'started', runId: r2 } as never);
    expect(useDebug.getState().pausedRuns[r1]).toBeTruthy();   // the second start keeps where the first is paused
    sent.length = 0;
    await stepRun('d1', 'over');
    expect(sent.find((r) => r.t === 'step')).toMatchObject({ runId: r1 });
    onEngineEvent({ t: 'paused', runId: r1, program: '/p/a.lfp', path: '', nodeId: 'n2' } as never);
    sent.length = 0;
    togglePause('d1');
    expect(sent).toEqual([expect.objectContaining({ t: 'resume', runId: r1 })]);
    sent.length = 0;
    togglePause('d2');
    expect(sent).toEqual([expect.objectContaining({ t: 'pause', runId: r2 })]);
  });
});
