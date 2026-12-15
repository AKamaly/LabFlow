import { describe, expect, it } from 'vitest';
import { openHandleCount, putHandle } from '../engine/nodes/handles';
import { openClientCount, registerClient } from './modbus/clients';
import { closeRunResources } from './run-cleanup';
import { closeRunResources as fromIndex } from './index';

function fakes(fail?: string) {
  const calls: string[] = [];
  const step = (name: string) => async (arg?: unknown) => {
    calls.push(arg === undefined ? name : `${name} ${String(arg)}`);
    if (name === fail) throw new Error(`${name} broke`);
  };
  return {
    calls,
    sessions: { closeAll: step('sessions') },
    closers: { modbus: step('modbus'), net: step('net'), handles: step('handles') },
  };
}

describe('closeRunResources', () => {
  it('closes the session pool, Modbus clients, network and run handles once each', async () => {
    const f = fakes();
    const errors = await closeRunResources('run-7', { sessions: f.sessions, closers: f.closers });
    expect(errors).toEqual([]);
    expect([...f.calls].sort()).toEqual(['handles run-7', 'modbus run-7', 'net run-7', 'sessions']);
  });

  it('a failing closer does not stop the others and is reported', async () => {
    const f = fakes('net');
    const errors = await closeRunResources('run-8', { sessions: f.sessions, closers: f.closers });
    expect(errors).toEqual(['net broke']);
    expect(f.calls).toHaveLength(4);
  });

  it('without a run id it closes every handle', async () => {
    const f = fakes();
    await closeRunResources(undefined, { closers: f.closers });
    expect([...f.calls].sort()).toEqual(['handles', 'modbus', 'net']);
  });

  it('the real closers empty the Modbus registry and the run handles', async () => {
    let closed = 0;
    putHandle('log', 'cleanup-run', {}, () => { closed++; });
    putHandle('log', 'other-run', {}, () => { closed += 100; });
    registerClient({ resource: 'MODBUS-TCP::x::1', unit: 1, transact: async () => new Uint8Array(), close: async () => { closed += 10; } },
      'cleanup-run');
    registerClient({ resource: 'MODBUS-TCP::y::1', unit: 1, transact: async () => new Uint8Array(), close: async () => { closed += 1000; } },
      'other-run');
    const handlesBefore = openHandleCount();
    const clientsBefore = openClientCount();
    await fromIndex('cleanup-run');
    expect(closed).toBe(11);
    expect(openClientCount()).toBe(clientsBefore - 1);
    expect(openHandleCount()).toBe(handlesBefore - 1);
    await closeRunResources();
    expect(closed).toBe(1111);
    expect(openClientCount()).toBe(0);
  });

  it('I4: one run ending leaves another run\'s Modbus client and stream open', async () => {
    const { getClient } = await import('./modbus/clients');
    const { getStream, openStream, openStreamCount } = await import('./net/hub');
    const a = registerClient({ resource: 'MODBUS-TCP::a::1', unit: 1, transact: async () => new Uint8Array(), close: async () => {} }, 'run-A');
    registerClient({ resource: 'MODBUS-TCP::b::1', unit: 1, transact: async () => new Uint8Array(), close: async () => {} }, 'run-B');
    const sA = await openStream({ role: 'reader', listen: true, host: '127.0.0.1', port: 0, buffer: 4 }, 'run-A');
    await openStream({ role: 'reader', listen: true, host: '127.0.0.1', port: 0, buffer: 4 }, 'run-B');
    const streamsBefore = openStreamCount();
    await closeRunResources('run-B');
    expect(() => getClient(a)).not.toThrow();
    expect(() => getStream(sA.id)).not.toThrow();
    expect(openStreamCount()).toBe(streamsBefore - 1);
    await closeRunResources('run-A');
    expect(() => getClient(a)).toThrow(/is not open/);
    expect(() => getStream(sA.id)).toThrow(/is not open/);
  });
});
