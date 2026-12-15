import { describe, expect, it } from 'vitest';
import { createEngineServer } from '../engine/server';
import type { EngineEvent, EngineRequest } from '../engine/contracts';
import { instrumentService } from './project-ipc';

function inProcessEngine(deps: Parameters<typeof createEngineServer>[1] = {}) {
  const listeners = new Set<(e: EngineEvent) => void>();
  const server = createEngineServer((e) => listeners.forEach((l) => l(e)), deps);
  return {
    request: (r: EngineRequest) => server.handle(r),
    on: (cb: (e: EngineEvent) => void) => (listeners.add(cb), () => listeners.delete(cb)),
  };
}

describe('instrument service (I15)', () => {
  it('Find lists the simulated instruments through the engine', async () => {
    const svc = instrumentService(inProcessEngine());
    const list = await svc.find();
    expect(list.map((r) => r.resource)).toEqual(['SIM::DMM', 'SIM::PSU', 'SIM::SCOPE']);
  });

  it('Identify sends *IDN? and returns the reply; a failure rejects with the message', async () => {
    const pool = {
      open: async (r: string) => (r === 'SIM::DMM' ? 's1' : Promise.reject(new Error(`Cannot open ${r}.`))),
      query: async (_id: string, cmd: string) => (cmd === '*IDN?' ? 'LabFlow,SIM-DMM,0,1.0\n' : ''),
      write: async () => {}, read: async () => '', close: async () => {}, closeAll: async () => {}, clear: async () => {},
      discover: async () => [], info: () => ({ resource: 'SIM::DMM', simulated: true }),
    };
    const svc = instrumentService(inProcessEngine({ sessions: () => pool }));
    expect(await svc.identify('SIM::DMM')).toBe('LabFlow,SIM-DMM,0,1.0');
    await expect(svc.identify('TCPIP::nope::INSTR')).rejects.toThrow('Cannot open TCPIP::nope::INSTR.');
  });

  it('lists USB DAQ devices through the engine (USB DAQ)', async () => {
    const dev = { vid: 0x0cd5, pid: 7, vendor: 'labjack', supported: true } as never;
    expect(await instrumentService(inProcessEngine({ daqDevices: async () => [dev] })).daqDevices()).toEqual([dev]);
    expect(await instrumentService(inProcessEngine()).daqDevices()).toEqual([]);
  });

  it('a silent engine times out with a plain message', async () => {
    const svc = instrumentService({ request: () => {}, on: () => () => {} }, { findMs: 20 });
    await expect(svc.find()).rejects.toThrow('Finding instruments took too long. Try again.');
  });
});
