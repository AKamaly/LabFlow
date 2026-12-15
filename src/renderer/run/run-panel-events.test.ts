// the run store keeps registered panel events, property overrides and chart clears
// for the root panel, forwards panel events to the engine, and clears them when the run ends.
import { beforeEach, describe, expect, it } from 'vitest';
import type { EngineRequest } from '../../engine/contracts';
import type { RunStartOptions } from '../../shared/ipc';
import { useMirror } from '../store/mirror';
import { docRun, onEngineEvent, sendUiEvent, startRun, useRun } from './run-store';

const sent: EngineRequest[] = [];
let runId = '';

beforeEach(async () => {
  sent.length = 0;
  (globalThis as unknown as { window: unknown }).window = {
    lf: {
      run: { start: async (_d: string, _c: unknown, opts?: RunStartOptions) => ({ ok: true, value: { runId: (runId = opts!.runId!), root: '/p/a.lfp' } }) },
      engine: { send: async (r: EngineRequest) => (sent.push(r), { ok: true, value: undefined }) },
    },
  };
  useRun.setState({ byDoc: {}, runToDoc: {}, controls: {}, dialogs: [], log: [] });
  useMirror.setState((s) => ({ compile: { ...s.compile, d1: { ok: true, graph: null, coercions: [] } }, paths: { ...s.paths, d1: '/p/a.lfp' } }));
  await startRun('d1');
});

describe('panel events and properties during a run', () => {
  it('keeps registrations, forwards uiEvent, folds panelProp and clearChart, and clears them at the end', () => {
    onEngineEvent({ t: 'started', runId, registered: [{ itemId: 'go', type: 'valueChange' }] });
    expect(docRun('d1').registered).toEqual([{ itemId: 'go', type: 'valueChange' }]);
    sendUiEvent('d1', { itemId: 'go', type: 'valueChange', old: false, new: true });
    expect(sent.at(-1)).toEqual({ t: 'uiEvent', runId, program: '/p/a.lfp', callPath: '', itemId: 'go', type: 'valueChange', old: false, new: true });
    onEngineEvent({ t: 'panelProp', runId, program: '/p/a.lfp', callPath: '', itemId: 'lamp', prop: 'visible', value: false } as never);
    expect(docRun('d1').runProps).toEqual({ lamp: { visible: false } });
    onEngineEvent({ t: 'panelProp', runId, program: '/p/sub.lfp', callPath: 'x', itemId: 'lamp', prop: 'visible', value: true } as never);
    expect(docRun('d1').runProps).toEqual({ lamp: { visible: false } });
    onEngineEvent({ t: 'panelAction', runId, program: '/p/a.lfp', callPath: '', itemId: 'chart', action: 'clearChart' });
    expect(docRun('d1').chartClears?.['chart']).toBe(1);
    onEngineEvent({ t: 'finished', runId, indicators: {}, result: { status: 'ok', durationMs: 1 } });
    expect(docRun('d1')).toMatchObject({ registered: [], runProps: {}, chartClears: {} });
  });
});
