import { describe, expect, it } from 'vitest';
import { runtimeStep } from './runtime-flow';

const ok = { ok: true, graph: null, coercions: [] } as never;
const bad = { ok: false, errors: [], coercions: [] } as never;

describe('runtime flow', () => {
  it('waits for the compile, then starts once', () => {
    expect(runtimeStep({ compile: undefined, started: false, engine: 'idle' })).toBe('wait');
    expect(runtimeStep({ compile: ok, started: false, engine: 'idle' })).toBe('start');
    expect(runtimeStep({ compile: bad, started: false, engine: 'idle' })).toBe('broken');
  });
  it('closes when the run stops and stays open on an error', () => {
    expect(runtimeStep({ compile: ok, started: true, engine: 'running' })).toBe('running');
    expect(runtimeStep({ compile: ok, started: true, engine: 'idle' })).toBe('running');
    expect(runtimeStep({ compile: ok, started: true, engine: 'idle', lastStatus: 'ok' })).toBe('close');
    expect(runtimeStep({ compile: ok, started: true, engine: 'idle', lastStatus: 'aborted' })).toBe('close');
    expect(runtimeStep({ compile: ok, started: true, engine: 'idle', lastStatus: 'error' })).toBe('showError');
  });
});
