import { afterEach, describe, expect, it } from 'vitest';
import type { ModbusClient } from '../../io/modbus/client';
import { closeAllClients, openClientCount, registerClient, setModbusTransports } from '../../io/modbus/clients';
import { runAsync, testRegistry } from './test-helpers';

/** A fake device: records every request PDU and answers from a function. */
function fake(answer: (pdu: Uint8Array) => number[]): ModbusClient & { sent: number[][]; closed: boolean } {
  const c = {
    resource: 'fake', unit: 1, sent: [] as number[][], closed: false,
    async transact(pdu: Uint8Array) { c.sent.push([...pdu]); return Uint8Array.from(answer(pdu)); },
    async close() { c.closed = true; },
  };
  return c;
}
afterEach(async () => { await closeAllClients(); setModbusTransports({}); });

const KINDS = ['mb.open', 'mb.readCoils', 'mb.readDiscrete', 'mb.readHolding', 'mb.readInput', 'mb.writeCoil', 'mb.writeCoils', 'mb.writeRegister', 'mb.writeRegisters', 'mb.close'];

describe('modbus nodes', () => {
  it('are all registered under Instruments', () => {
    for (const k of KINDS) expect(testRegistry().get(k)?.category, k).toBe('Instruments');
  });
  it('mb.open opens through the injected port factory and mb.close closes it', async () => {
    let closed = false;
    setModbusTransports({ port: async () => ({ write: async () => {}, onData: () => () => {}, close: async () => { closed = true; } }) });
    const { session } = await runAsync('mb.open', { resource: 'MODBUS-RTU::/dev/cu.x::9600::2' });
    expect(typeof session).toBe('string');
    expect(openClientCount()).toBe(1);
    await runAsync('mb.close', { session });
    expect(closed).toBe(true);
    expect(openClientCount()).toBe(0);
    await runAsync('mb.close', { session }); // second close does nothing
  });
  it('mb.open rejects a non-Modbus resource', async () => {
    await expect(runAsync('mb.open', { resource: 'SIM::DMM' })).rejects.toThrow(/not a Modbus resource/);
  });
  it('an unknown session says so', async () => {
    await expect(runAsync('mb.readHolding', { session: 'nope', address: 0, count: 1 })).rejects.toThrow(/not open/);
  });
  it('mb.readHolding decodes f32 in both word orders', async () => {
    const dev = fake(() => [3, 4, 0x3f, 0xc0, 0x00, 0x00]);
    const session = registerClient(dev);
    const big = await runAsync('mb.readHolding', { session, address: 100, count: 2 }, { decode: 'f32' });
    expect(big.values).toEqual([1.5]);
    expect(big.session).toBe(session);
    expect(dev.sent[0]).toEqual([3, 0, 100, 0, 2]);
    const little = await runAsync('mb.readHolding', { session, address: 100, count: 2 }, { decode: 'f32', wordOrder: 'little' });
    expect(little.values[0]).not.toBe(1.5);
  });
  it('mb.readHolding defaults to u16 and count 1; mb.readInput uses function 4', async () => {
    const dev = fake((p) => [p[0], 2, 0x01, 0x02]);
    const session = registerClient(dev);
    expect((await runAsync('mb.readHolding', { session, address: 0 })).values).toEqual([0x0102]);
    expect((await runAsync('mb.readInput', { session, address: 5, count: 1 }, { decode: 'i16' })).values).toEqual([0x0102]);
    expect(dev.sent.map((p) => p[0])).toEqual([3, 4]);
  });
  it('an odd count for a 32-bit decode is refused', async () => {
    const session = registerClient(fake(() => []));
    await expect(runAsync('mb.readHolding', { session, address: 0, count: 3 }, { decode: 'u32' })).rejects.toThrow(/multiple of 2/);
  });
  it('exception 2 reaches the run as a plain message', async () => {
    const session = registerClient(fake((p) => [p[0] | 0x80, 2]));
    await expect(runAsync('mb.readHolding', { session, address: 60000, count: 1 })).rejects.toThrow(/Illegal data address/);
  });
  it('mb.readCoils and mb.readDiscrete give booleans', async () => {
    const dev = fake((p) => [p[0], 1, 0b0101]);
    const session = registerClient(dev);
    expect((await runAsync('mb.readCoils', { session, address: 0, count: 4 })).values).toEqual([true, false, true, false]);
    expect((await runAsync('mb.readDiscrete', { session, address: 0, count: 3 })).values).toEqual([true, false, true]);
    expect(dev.sent.map((p) => p[0])).toEqual([1, 2]);
  });
  it('write nodes send the right PDUs', async () => {
    const dev = fake((p) => [...p.subarray(0, 5)]);
    const session = registerClient(dev);
    await runAsync('mb.writeCoil', { session, address: 3, value: true });
    await runAsync('mb.writeCoils', { session, address: 8, values: [true, false, true] });
    await runAsync('mb.writeRegister', { session, address: 1, value: 513 });
    await runAsync('mb.writeRegister', { session, address: 1, value: 1.5 }, { encode: 'f32' });
    await runAsync('mb.writeRegisters', { session, address: 20, values: [1, 2] }, { encode: 'u16' });
    expect(dev.sent).toEqual([
      [5, 0, 3, 0xff, 0],
      [15, 0, 8, 0, 3, 1, 0b101],
      [6, 0, 1, 2, 1],
      [16, 0, 1, 0, 2, 4, 0x3f, 0xc0, 0, 0],
      [16, 0, 20, 0, 2, 4, 0, 1, 0, 2],
    ]);
  });
  it('a write that is out of range fails before anything is sent', async () => {
    const dev = fake(() => []);
    const session = registerClient(dev);
    await expect(runAsync('mb.writeRegister', { session, address: 0, value: 70000 })).rejects.toThrow(/range/);
    expect(dev.sent).toEqual([]);
  });
});
