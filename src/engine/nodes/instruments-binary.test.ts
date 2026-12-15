// Binary I/O, serial and VISA options on the instrument nodes, against the real session pool and the simulated scope.
import { describe, expect, it } from 'vitest';
import { decodeBinary } from '../../io/binary';
import { SessionPool } from '../../io/session-pool';
import type { SessionPoolLike } from '../registry';
import { runAsync } from './test-helpers';

describe('Read Binary Block, Read Bytes and Write Bytes', () => {
  it('reads the simulated scope waveform as signed bytes (CURVe?) and as 16-bit words in both byte orders (WAV:DATA?)', async () => {
    const sessions = new SessionPool();
    const o = await runAsync('instr.open', { resource: 'SIM::SCOPE' }, {}, { sessions });
    const curve = await runAsync('instr.readBlock', { session: o.session, command: 'CURV?' }, { type: 'i8' }, { sessions });
    expect(curve.errOut.status).toBe(false);
    expect(curve.values).toHaveLength(1000);
    expect(curve.values[0]).toBe(0);
    expect(curve.values[25]).toBe(100);
    expect(curve.values[75]).toBe(-100);
    expect(curve.session).toBe(o.session);

    await runAsync('instr.write', { session: o.session, command: 'WAV:FORM WORD' }, {}, { sessions });
    const big = await runAsync('instr.readBlock', { session: o.session, command: 'WAV:DATA?' }, { type: 'i16', byteOrder: 'big' }, { sessions });
    expect(big.values[25]).toBe(25000);
    await runAsync('instr.write', { session: o.session, command: 'WAV:BYT LSBF' }, {}, { sessions });
    const little = await runAsync('instr.readBlock', { session: o.session, command: 'WAV:DATA?' }, { type: 'i16', byteOrder: 'little' }, { sessions });
    expect(little.values).toEqual(big.values);
    const unsigned = await runAsync('instr.readBlock', { session: o.session, command: 'WAV:DATA?' }, { type: 'u8' }, { sessions });
    expect(unsigned.values).toHaveLength(2000);
    // The session still answers text after binary reads.
    const q = await runAsync('instr.query', { session: o.session, command: '*IDN?' }, {}, { sessions });
    expect(q.text).toBe('LabFlow,SIM-SCOPE,0,1.0');
    await sessions.closeAll();
  });

  it('a block whose length is not a whole number of elements is error 5104', async () => {
    const sessions = { writeBytes: async () => {}, readBytes: async () => new Uint8Array(), write: async () => {},
      readBlock: async () => Uint8Array.from([1, 2, 3]) } as unknown as SessionPoolLike;
    const r = await runAsync('instr.readBlock', { session: 's1' }, { type: 'f64' }, { sessions });
    expect(r.errOut).toMatchObject({ status: true, code: 5104, source: '3 bytes is not a whole number of f64 elements (8 bytes each).' });
    expect(r.values).toEqual([]);
  });

  it('Read Bytes takes the header, then the data, of a block', async () => {
    const sessions = new SessionPool();
    const o = await runAsync('instr.open', { resource: 'SIM::SCOPE' }, {}, { sessions });
    await runAsync('instr.write', { session: o.session, command: 'CURV?' }, {}, { sessions });
    const head = await runAsync('instr.readBytes', { session: o.session, count: 6 }, {}, { sessions });
    expect(Buffer.from(head.bytes).toString('latin1')).toBe('#41000');
    const data = await runAsync('instr.readBytes', { session: o.session, count: 1000 }, {}, { sessions });
    expect(decodeBinary(Uint8Array.from(data.bytes), 'i8')[25]).toBe(100);
    const bad = await runAsync('instr.readBytes', { session: o.session, count: -1 }, {}, { sessions });
    expect(bad.errOut).toMatchObject({ status: true, code: 5104 });
    await sessions.closeAll();
  });

  it('Write Bytes reduces each number to a byte and sends them with no termination', async () => {
    const sent: number[][] = [];
    const sessions = { writeBytes: async (_id: string, b: Uint8Array | readonly number[]) => { sent.push([...b]); },
      readBytes: async () => new Uint8Array(), readBlock: async () => new Uint8Array() } as unknown as SessionPoolLike;
    const w = await runAsync('instr.writeBytes', { session: 's1', bytes: [0, 10, 255, 256, -1, 3.9] }, {}, { sessions });
    expect(w.errOut.status).toBe(false);
    expect(sent).toEqual([[0, 10, 255, 0, 255, 3]]);
  });

  it('a pool without binary I/O gives a clear 5104', async () => {
    const sessions = { write: async () => {} } as unknown as SessionPoolLike;
    const r = await runAsync('instr.readBytes', { session: 's1', count: 2 }, {}, { sessions });
    expect(r.errOut).toMatchObject({ status: true, code: 5104, source: 'Read Bytes needs binary instrument I/O, which this run does not have.' });
  });
});

describe('Open Serial Instrument and the VISA backend', () => {
  it('passes the serial settings to the pool and checks them first', async () => {
    const opened: { resource: string; opts: unknown }[] = [];
    const sessions = { open: async (resource: string, opts: unknown) => { opened.push({ resource, opts }); return 's1'; },
      info: () => ({ resource: 'COM3', simulated: false }) } as unknown as SessionPoolLike;
    const o = await runAsync('instr.openSerial', { resource: 'COM3', baud: 115200, dataBits: 7, parity: 'odd', stopBits: 2, flowControl: 'rts-cts', termination: '\r' }, {}, { sessions });
    expect(o.errOut.status).toBe(false);
    expect(opened[0]).toEqual({ resource: 'COM3', opts: { timeoutMs: 5000, termination: '\r', baud: 115200,
      serial: { dataBits: 7, parity: 'odd', stopBits: 2, flowControl: 'rts-cts' } } });
    const v = await runAsync('instr.openSerial', { resource: 'ASRL3::INSTR' }, { backend: 'visa' }, { sessions });
    expect(v.errOut.status).toBe(false);
    expect(opened[1].opts).toMatchObject({ baud: 9600, backend: 'visa', serial: { dataBits: 8, parity: 'none', stopBits: 1, flowControl: 'none' } });
    const bad = await runAsync('instr.openSerial', { resource: 'COM3', parity: 'purple' }, {}, { sessions });
    expect(bad.errOut).toMatchObject({ status: true, code: 5103, source: 'Parity "purple" is not none, odd, even, mark or space.' });
    const baud = await runAsync('instr.openSerial', { resource: 'COM3', baud: 12.5 }, {}, { sessions });
    expect(baud.errOut).toMatchObject({ status: true, code: 5103 });
    expect(opened).toHaveLength(2);
  });

  it('Open Instrument passes backend visa only when it is chosen; old files have no config and get auto', async () => {
    const opened: unknown[] = [];
    const sessions = { open: async (_r: string, opts: unknown) => { opened.push(opts); return 's1'; },
      info: () => ({ resource: 'x', simulated: false }) } as unknown as SessionPoolLike;
    await runAsync('instr.open', { resource: 'USB0::0x1::0x2::S::INSTR' }, {}, { sessions });
    await runAsync('instr.open', { resource: 'USB0::0x1::0x2::S::INSTR' }, { backend: 'visa' }, { sessions });
    expect(opened).toEqual([{ timeoutMs: 5000, termination: '\n' }, { timeoutMs: 5000, termination: '\n', backend: 'visa' }]);
  });

  it('a GPIB resource with no VISA library installed fails with 5103 saying a VISA library is needed', async () => {
    const { useFfi } = await import('../../io/ffi');
    useFfi({ exists: () => false });
    try {
      const sessions = new SessionPool();
      const o = await runAsync('instr.open', { resource: 'GPIB0::5::INSTR' }, {}, { sessions });
      expect(o.errOut.status).toBe(true);
      expect(o.errOut.code).toBe(5103);
      expect(o.errOut.source).toContain('GPIB0::5::INSTR needs a VISA library');
    } finally {
      useFfi(null);
    }
  });
});
