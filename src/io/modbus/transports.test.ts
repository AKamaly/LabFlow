import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { readBits, readRegisters, writeCoil, writeCoils, writeRegister, writeRegisters } from './client';
import { closeAllClients, getClient, openClientCount, openModbus, setModbusTransports } from './clients';
import { crc16Modbus } from './pdu';
import { ModbusException } from './pdu';
import { ModbusRtuClient, type RtuPort } from './rtu';
import { ModbusTcpClient } from './tcp';

// A fake TCP slave. handler gets (unit, pdu) and gives the reply PDU, or null to stay silent.
async function slave(handler: (unit: number, pdu: Buffer) => Buffer | null, opts: { split?: boolean } = {}) {
  const sockets: net.Socket[] = [];
  const server = net.createServer((s) => {
    sockets.push(s);
    let buf = Buffer.alloc(0);
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 7) {
        const len = buf.readUInt16BE(4);
        if (buf.length < 6 + len) return;
        const frame = buf.subarray(0, 6 + len);
        buf = buf.subarray(6 + len);
        const reply = handler(frame[6], frame.subarray(7));
        if (!reply) continue;
        const out = Buffer.alloc(7 + reply.length);
        frame.copy(out, 0, 0, 4);
        out.writeUInt16BE(reply.length + 1, 4);
        out[6] = frame[6];
        reply.copy(out, 7);
        if (opts.split) { s.write(out.subarray(0, 3)); setTimeout(() => s.write(out.subarray(3)), 5); } else s.write(out);
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as net.AddressInfo).port;
  return { port, close: () => { sockets.forEach((s) => s.destroy()); server.close(); } };
}

let cleanup: Array<() => void> = [];
afterEach(async () => {
  await closeAllClients();
  setModbusTransports({});
  cleanup.forEach((f) => f());
  cleanup = [];
});

describe('Modbus TCP against a fake slave', () => {
  it('reads holding registers with FC3', async () => {
    const s = await slave((unit, pdu) => (pdu[0] === 3 ? Buffer.from([3, 4, 0x3f, 0xc0, 0x00, 0x00]) : null));
    cleanup.push(s.close);
    const c = await ModbusTcpClient.open('127.0.0.1', s.port, 1);
    expect(await readRegisters(c, 3, 0, 2, 'f32', 'big')).toEqual([1.5]);
    expect(await readRegisters(c, 3, 0, 2, 'u16', 'big')).toEqual([0x3fc0, 0]);
    await c.close();
  });
  it('handles a reply that arrives in two pieces', async () => {
    const s = await slave(() => Buffer.from([3, 2, 0x00, 0x2a]), { split: true });
    cleanup.push(s.close);
    const c = await ModbusTcpClient.open('127.0.0.1', s.port, 1);
    expect(await readRegisters(c, 3, 0, 1, 'u16', 'big')).toEqual([42]);
    await c.close();
  });
  it('maps exception 2 to a plain message', async () => {
    const s = await slave((_u, pdu) => Buffer.from([pdu[0] | 0x80, 2]));
    cleanup.push(s.close);
    const c = await ModbusTcpClient.open('127.0.0.1', s.port, 1);
    await expect(readRegisters(c, 3, 9999, 1, 'u16', 'big')).rejects.toThrow(/Illegal data address/);
    await expect(readRegisters(c, 3, 9999, 1, 'u16', 'big')).rejects.toBeInstanceOf(ModbusException);
    await c.close();
  });
  it('reads bits and writes with the right echoes', async () => {
    const seen: number[][] = [];
    const s = await slave((_u, pdu) => {
      seen.push([...pdu]);
      if (pdu[0] === 1) return Buffer.from([1, 1, 0b101]);
      return Buffer.from(pdu.subarray(0, 5)); // FC5, 6, 15, 16 echo address and value or quantity
    });
    cleanup.push(s.close);
    const c = await ModbusTcpClient.open('127.0.0.1', s.port, 7);
    expect(await readBits(c, 1, 0, 3)).toEqual([true, false, true]);
    await writeCoil(c, 4, true);
    await writeCoils(c, 8, [true, true]);
    await writeRegister(c, 2, 77, 'u16', 'big');
    await writeRegister(c, 2, 1.5, 'f32', 'big');
    await writeRegisters(c, 10, [1, 2, 3], 'u16', 'big');
    expect(seen.map((p) => p[0])).toEqual([1, 5, 15, 6, 16, 16]);
    await c.close();
  });
  it('times out when the device is silent', async () => {
    const s = await slave(() => null);
    cleanup.push(s.close);
    const c = await ModbusTcpClient.open('127.0.0.1', s.port, 1, { timeoutMs: 50 });
    await expect(readRegisters(c, 3, 0, 1, 'u16', 'big')).rejects.toThrow(/did not answer within 50 ms/);
    await c.close();
  });
  it('abort settles a blocked read within 100 ms', async () => {
    const s = await slave(() => null);
    cleanup.push(s.close);
    const c = await ModbusTcpClient.open('127.0.0.1', s.port, 1, { timeoutMs: 60_000 });
    const ac = new AbortController();
    const p = readRegisters(c, 3, 0, 1, 'u16', 'big', ac.signal);
    const t0 = Date.now();
    setTimeout(() => ac.abort(), 10);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - t0).toBeLessThan(100);
    await c.close();
  });
  it('a late reply to a timed out request does not answer the next one', async () => {
    let n = 0;
    const s = await slave(() => (++n === 1 ? null : Buffer.from([3, 2, 0, 9])));
    cleanup.push(s.close);
    const c = await ModbusTcpClient.open('127.0.0.1', s.port, 1, { timeoutMs: 40 });
    await expect(readRegisters(c, 3, 0, 1, 'u16', 'big')).rejects.toThrow(/did not answer/);
    expect(await readRegisters(c, 3, 0, 1, 'u16', 'big')).toEqual([9]);
    await c.close();
  });
  it('openModbus registers a session and closeAll empties the registry', async () => {
    const s = await slave(() => Buffer.from([3, 2, 0, 5]));
    cleanup.push(s.close);
    const id = await openModbus(`MODBUS-TCP::127.0.0.1::${s.port}::1`);
    expect(getClient(id).unit).toBe(1);
    expect(openClientCount()).toBe(1);
    await closeAllClients();
    expect(openClientCount()).toBe(0);
    expect(() => getClient(id)).toThrow(/not open/);
  });
  it('connection refused gives a plain message', async () => {
    await expect(openModbus('MODBUS-TCP::127.0.0.1::1::1')).rejects.toThrow(/Could not connect/);
  });
});

// A fake serial port with a slave behind it.
function fakePort(reply: (frame: Uint8Array) => Uint8Array[] | null): RtuPort & { written: Uint8Array[]; closed: boolean } {
  let cb: ((c: Uint8Array) => void) | null = null;
  const port = {
    written: [] as Uint8Array[],
    closed: false,
    async write(data: Uint8Array) {
      port.written.push(data);
      const chunks = reply(data);
      chunks?.forEach((c, i) => setTimeout(() => cb?.(c), i * 3));
    },
    onData(f: (c: Uint8Array) => void) { cb = f; return () => { cb = null; }; },
    async close() { port.closed = true; },
  };
  return port;
}
function rtuFrame(unit: number, pdu: number[]): Uint8Array {
  const body = Uint8Array.from([unit, ...pdu]);
  const crc = crc16Modbus(body);
  return Uint8Array.from([...body, crc & 0xff, crc >> 8]);
}

describe('Modbus RTU with a fake port', () => {
  it('sends unit, PDU and CRC low byte first', async () => {
    const port = fakePort(() => [rtuFrame(1, [3, 2, 0, 1])]);
    const c = new ModbusRtuClient('r', 1, port, 200);
    await readRegisters(c, 3, 0, 10, 'u16', 'big').catch(() => undefined);
    expect([...port.written[0]]).toEqual([0x01, 0x03, 0x00, 0x00, 0x00, 0x0a, 0xc5, 0xcd]);
    await c.close();
  });
  it('reads registers when the reply arrives in pieces', async () => {
    const full = rtuFrame(2, [3, 4, 0x3f, 0xc0, 0, 0]);
    const port = fakePort(() => [full.subarray(0, 2), full.subarray(2, 5), full.subarray(5)]);
    const c = new ModbusRtuClient('r', 2, port, 500);
    expect(await readRegisters(c, 3, 0, 2, 'f32', 'big')).toEqual([1.5]);
    await c.close();
  });
  it('maps an exception frame', async () => {
    const port = fakePort(() => [rtuFrame(1, [0x83, 2])]);
    const c = new ModbusRtuClient('r', 1, port, 500);
    await expect(readRegisters(c, 3, 0, 1, 'u16', 'big')).rejects.toThrow(/Illegal data address/);
    await c.close();
  });
  it('rejects a reply with a bad CRC', async () => {
    const bad = rtuFrame(1, [3, 2, 0, 1]);
    bad[bad.length - 1] ^= 0xff;
    const port = fakePort(() => [bad]);
    const c = new ModbusRtuClient('r', 1, port, 500);
    await expect(readRegisters(c, 3, 0, 1, 'u16', 'big')).rejects.toThrow(/CRC/);
    await c.close();
  });
  it('rejects a reply from the wrong unit', async () => {
    const port = fakePort(() => [rtuFrame(9, [3, 2, 0, 1])]);
    const c = new ModbusRtuClient('r', 1, port, 500);
    await expect(readRegisters(c, 3, 0, 1, 'u16', 'big')).rejects.toThrow(/unit 9/);
    await c.close();
  });
  it('write echo over RTU, then times out when silent, and abort is fast', async () => {
    const port = fakePort((f) => (f[1] === 5 ? [rtuFrame(1, [...f.subarray(1, 6)])] : null));
    const c = new ModbusRtuClient('r', 1, port, 40);
    await writeCoil(c, 3, true);
    await expect(readBits(c, 1, 0, 1)).rejects.toThrow(/did not answer/);
    const ac = new AbortController();
    const c2 = new ModbusRtuClient('r', 1, port, 60_000);
    const p = readBits(c2, 1, 0, 1, ac.signal);
    const t0 = Date.now();
    setTimeout(() => ac.abort(), 10);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - t0).toBeLessThan(100);
  });
  it('close closes the port; openModbus uses an injected port factory', async () => {
    const port = fakePort(() => null);
    setModbusTransports({ port: async (path, baud, parity) => { expect([path, baud, parity]).toEqual(['/dev/cu.x', 19200, 'even']); return port; } });
    const id = await openModbus('MODBUS-RTU::/dev/cu.x::19200::4::parity=even');
    expect(getClient(id).unit).toBe(4);
    await closeAllClients();
    expect(port.closed).toBe(true);
  });
});
