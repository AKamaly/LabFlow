// Instrument nodes. Every node carries errIn and errOut; nodes after Open also pass the session along.
// Error codes: 5101 no number in a reply, 5102 session missing or closed, 5103 open failed, 5104 instrument I/O failed.
import { z } from 'zod';
import { decodeBinary, BINARY_ELEMENT_TYPES, type BinaryElementType } from '../../io/binary';
import { noteOpenedSession } from '../../io/drivers/runtime';
import { normalizeSerialSettings } from '../../io/serial-ports';
import type { NodeContext, NodeDef, NodeRegistry, PortDef, SessionPoolLike } from '../registry';
import { ERR_IN, ERR_OUT, NodeError, guarded } from './errflow';
import { recordSession } from './session-log';

const SESSION: PortDef = { id: 'session', label: 'session', type: { k: 'session' } };
const SESSION_OUT: PortDef = { id: 'session', label: 'session', type: { k: 'session' } };
const S = { k: 'string' } as const;
const ALIASES = ['dmm read', 'measure', 'scpi', 'query', 'visa'];

const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/;

function sid(i: Record<string, unknown>): string {
  const s = i.session;
  if (typeof s !== 'string' || s === '') throw new NodeError(5102, 'No open instrument session');
  return s;
}

/** Runs an I/O call on a session, giving closed or unknown sessions their own code. */
async function io<T>(id: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') throw e;
    const msg = e instanceof Error ? e.message : String(e);
    if (/not open|closed|unknown session|no such session|invalid session/i.test(msg)) throw new NodeError(5102, `Session ${id} is closed or unknown: ${msg}`);
    throw new NodeError(5104, msg);
  }
}

const chain = (i: Record<string, unknown>) => ({ session: typeof i.session === 'string' ? i.session : '' });

const backendCfg = z.object({ backend: z.enum(['auto', 'visa']).default('auto') });
type BackendCfg = z.infer<typeof backendCfg>;
const BACKEND_DOC = 'GPIB, PXI and VXI resources (GPIB0::5::INSTR) open through the VISA library from your instrument or interface vendor, when one is installed; without one the error says a VISA library is needed. Set backend to visa to open every resource through the VISA library instead of LabFlow\'s own transports.';

/** Opens a session and records it; open failures get code 5103. */
async function openSession(ctx: NodeContext, resource: string, opts: Record<string, unknown>): Promise<{ session: string }> {
  let id: string;
  try {
    id = await ctx.sessions.open(resource, opts);
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') throw e;
    throw new NodeError(5103, `Could not open ${resource}: ${e instanceof Error ? e.message : String(e)}`);
  }
  captureSession(ctx, id, resource);
  noteOpenedSession(ctx.sessions, id);   // picks class drivers now when *IDN? is already known
  return { session: id };
}

const open: NodeDef<BackendCfg> = {
  kind: 'instr.open', title: 'Open Instrument', category: 'Instruments', aliases: ['open instrument', 'connect', 'open session', 'gpib', ...ALIASES], glyph: 'open',
  inputs: [
    { id: 'resource', label: 'resource', type: S },
    { id: 'timeoutMs', label: 'timeout (ms)', type: { k: 'f64' }, optional: true, default: 5000 },
    { id: 'termination', label: 'termination', type: S, optional: true, default: '\n' },
    ERR_IN,
  ],
  outputs: [SESSION_OUT, ERR_OUT], effects: 'instrument', config: backendCfg,
  doc: `Opens a session to an instrument by resource text or project alias, such as SIM::DMM, TCPIP::192.168.1.5::5025::SOCKET, COM3 or GPIB0::5::INSTR. The timeout and the line termination apply to every read on that session. The reply to *IDN? is captured so a report can list which instrument produced its numbers, and it picks the driver file the class nodes (DMM, power supply, scope, function generator, load) use. ${BACKEND_DOC}`,
  evaluate: (i, ctx, cfg) => guarded(i, ctx.signal, 5103, { session: '' }, async () => {
    const resource = String(i.resource ?? '');
    if (!resource) throw new NodeError(5103, 'Open Instrument needs a resource');
    return openSession(ctx, resource, { timeoutMs: Number(i.timeoutMs ?? 5000), termination: String(i.termination ?? '\n'),
      ...(cfg?.backend === 'visa' ? { backend: 'visa' } : {}) });
  }),
};

const openSerial: NodeDef<BackendCfg> = {
  kind: 'instr.openSerial', title: 'Open Serial Instrument', category: 'Instruments', glyph: 'COM',
  aliases: ['open serial', 'serial port', 'com port', 'rs232', 'rs-232', 'uart', 'baud', 'configure serial port', ...ALIASES],
  inputs: [
    { id: 'resource', label: 'resource', type: S },
    { id: 'baud', label: 'baud rate', type: { k: 'u32' }, optional: true, default: 9600 },
    { id: 'dataBits', label: 'data bits', type: { k: 'u32' }, optional: true, default: 8 },
    { id: 'parity', label: 'parity', type: S, optional: true, default: 'none' },
    { id: 'stopBits', label: 'stop bits', type: { k: 'f64' }, optional: true, default: 1 },
    { id: 'flowControl', label: 'flow control', type: S, optional: true, default: 'none' },
    { id: 'termination', label: 'termination', type: S, optional: true, default: '\n' },
    { id: 'timeoutMs', label: 'timeout (ms)', type: { k: 'f64' }, optional: true, default: 5000 },
    ERR_IN,
  ],
  outputs: [SESSION_OUT, ERR_OUT], effects: 'instrument', config: backendCfg,
  doc: 'Opens a serial port with its line settings: baud rate, data bits (5 to 8), parity (none, odd, even, mark or space), stop bits (1, 1.5 or 2) and flow control (none, xon-xoff or rts-cts). The termination ends every read and is added to every write; the timeout applies to every read. The resource is a device path (ASRL/dev/cu.usbserial-1410::INSTR), a port number (ASRL3::INSTR or COM3, which is COM3 on Windows, /dev/ttyS2 on Linux and the third port the instrument scan lists on a Mac) or a project alias. The session then works with every instrument node. Set backend to visa to open the port through an installed VISA library.',
  evaluate: (i, ctx, cfg) => guarded(i, ctx.signal, 5103, { session: '' }, async () => {
    const resource = String(i.resource ?? '');
    if (!resource) throw new NodeError(5103, 'Open Serial Instrument needs a resource');
    const baud = Number(i.baud ?? 9600);
    if (!Number.isInteger(baud) || baud < 50 || baud > 4_000_000) throw new NodeError(5103, `Baud rate ${String(i.baud)} is not a whole number from 50 to 4000000.`);
    let serial;
    try {
      serial = normalizeSerialSettings({ dataBits: i.dataBits, parity: i.parity, stopBits: i.stopBits, flowControl: i.flowControl });
    } catch (e) {
      throw new NodeError(5103, e instanceof Error ? e.message : String(e));
    }
    return openSession(ctx, resource, { timeoutMs: Number(i.timeoutMs ?? 5000), termination: String(i.termination ?? '\n'), baud, serial,
      ...(cfg?.backend === 'visa' ? { backend: 'visa' } : {}) });
  }),
};

function captureSession(ctx: NodeContext, id: string, resource: string): void {
  try {
    const info = ctx.sessions.info(id);
    recordSession(ctx.runId, id, { resource: info.resource || resource, idn: info.idn ?? '', simulated: info.simulated });
  } catch {
    recordSession(ctx.runId, id, { resource, idn: '', simulated: resource.toUpperCase().startsWith('SIM::') });
  }
}

const write: NodeDef = {
  kind: 'instr.write', title: 'Write to Instrument', category: 'Instruments', aliases: ['write', 'send command', ...ALIASES], glyph: 'wr',
  inputs: [SESSION, { id: 'command', label: 'command', type: S }, ERR_IN],
  outputs: [SESSION_OUT, ERR_OUT], effects: 'instrument',
  doc: 'Sends a command to the instrument and does not wait for a reply. Use it for settings such as a range or an output state.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5104, chain(i), async () => {
    const id = sid(i);
    await io(id, () => ctx.sessions.write(id, String(i.command), ctx.signal));
    return chain(i);
  }),
};

const read: NodeDef = {
  kind: 'instr.read', title: 'Read from Instrument', category: 'Instruments', aliases: ['read', 'receive', ...ALIASES], glyph: 'rd',
  inputs: [SESSION, ERR_IN],
  outputs: [SESSION_OUT, { id: 'text', label: 'text', type: S }, ERR_OUT], effects: 'instrument',
  doc: 'Reads one reply from the instrument, up to the termination text or the timeout. Gives empty text and an error when the instrument does not answer in time.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5104, { ...chain(i), text: '' }, async () => {
    const id = sid(i);
    return { ...chain(i), text: await io(id, () => ctx.sessions.read(id, ctx.signal)) };
  }),
};

const query: NodeDef = {
  kind: 'instr.query', title: 'Query Instrument', category: 'Instruments', aliases: ['query', 'ask', 'write and read', ...ALIASES], glyph: 'q',
  inputs: [SESSION, { id: 'command', label: 'command', type: S }, ERR_IN],
  outputs: [SESSION_OUT, { id: 'text', label: 'text', type: S }, ERR_OUT], effects: 'instrument',
  doc: 'Sends a command and reads the reply as text. Use it for questions such as *IDN? or MEAS:VOLT:DC?.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5104, { ...chain(i), text: '' }, async () => {
    const id = sid(i);
    return { ...chain(i), text: await io(id, () => ctx.sessions.query(id, String(i.command), ctx.signal)) };
  }),
};

const queryNumber: NodeDef = {
  kind: 'instr.queryNumber', title: 'Query Number', category: 'Instruments', aliases: ['query number', 'measure', 'read value', ...ALIASES], glyph: 'q#',
  inputs: [SESSION, { id: 'command', label: 'command', type: S }, ERR_IN],
  outputs: [SESSION_OUT, { id: 'value', label: 'value', type: { k: 'f64' } }, ERR_OUT], effects: 'instrument',
  doc: 'Sends a command and gives the first number in the reply, so 3.300000E+00 and "VDC 3.3" both work. When the reply holds no number, the value is NaN and the error out carries code 5101 with the command and the reply.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5104, { ...chain(i), value: Number.NaN }, async () => {
    const id = sid(i);
    const command = String(i.command);
    const text = await io(id, () => ctx.sessions.query(id, command, ctx.signal));
    const m = NUMBER.exec(text);
    if (!m) throw new NodeError(5101, `${command} replied '${text.trim()}', no number`);
    return { ...chain(i), value: Number(m[0]) };
  }),
};

const clear: NodeDef = {
  kind: 'instr.clear', title: 'Clear Instrument', category: 'Instruments', aliases: ['clear', 'device clear', 'flush', ...ALIASES], glyph: 'clr',
  inputs: [SESSION, ERR_IN],
  outputs: [SESSION_OUT, ERR_OUT], effects: 'instrument',
  doc: 'Clears the instrument I/O. USB and LAN (VXI-11, HiSLIP) instruments get a device clear, which stops a pending reply and empties the buffers; socket and serial sessions drop any unread input. Use it to recover after a timeout. To clear the status registers and error queue, write *CLS.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5104, chain(i), async () => {
    const id = sid(i);
    await io(id, () => ctx.sessions.clear(id, ctx.signal));
    return chain(i);
  }),
};

const close: NodeDef = {
  kind: 'instr.close', title: 'Close Instrument', category: 'Instruments', aliases: ['close', 'disconnect', 'close session', ...ALIASES], glyph: 'shut',
  // The error input is `errorIn`, not `errIn`: the scheduler skips nodes whose errIn carries an error, and this
  // node must run then to close the session.
  inputs: [SESSION, { ...ERR_IN, id: 'errorIn' }],
  outputs: [ERR_OUT], effects: 'instrument',
  doc: 'Closes the session. The session is closed even when an error came in, so a failed run does not leave an instrument open.',
  evaluate: async (i, ctx) => {
    const incoming = i.errorIn as { status: boolean } | undefined;
    const id = typeof i.session === 'string' ? i.session : '';
    if (incoming?.status) {
      if (id) await ctx.sessions.close(id).catch(() => {});
      return { errOut: i.errorIn };
    }
    return guarded({}, ctx.signal, 5104, {}, async () => {
      if (!id) throw new NodeError(5102, 'No open instrument session');
      await io(id, () => ctx.sessions.close(id));
      return {};
    });
  },
};

const find: NodeDef = {
  kind: 'instr.find', title: 'Find Instruments', category: 'Instruments', aliases: ['find instruments', 'discover', 'scan', 'list resources', ...ALIASES], glyph: 'find',
  inputs: [{ id: 'filter', label: 'filter', type: S, optional: true, default: '' }, ERR_IN],
  outputs: [{ id: 'resources', label: 'resources', type: { k: 'array', of: S } }, ERR_OUT], effects: 'instrument',
  doc: 'Lists the instruments found on USB, serial and the local network, plus the built-in simulated ones. The filter keeps only resources whose text contains it, ignoring case.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5104, { resources: [] }, async () => {
    const found = (await ctx.sessions.discover()).map((r) => r.resource);
    const f = String(i.filter ?? '').toLowerCase();
    return { resources: found.filter((r) => r.toLowerCase().includes(f)) };
  }),
};

// ---- binary I/O ------------------------------------------------------------

type BinaryPool = Required<Pick<SessionPoolLike, 'writeBytes' | 'readBytes' | 'readBlock'>>;

function binaryPool(ctx: NodeContext, what: string): BinaryPool {
  const p = ctx.sessions;
  if (!p.writeBytes || !p.readBytes || !p.readBlock) throw new NodeError(5104, `${what} needs binary instrument I/O, which this run does not have.`);
  return p as BinaryPool;
}

/** A list of numbers as bytes: each is cut to a whole number and reduced to 0 to 255 (so -1 is 255). */
function asBytes(v: unknown): number[] {
  if (!Array.isArray(v)) throw new NodeError(5104, 'Write Bytes needs a list of numbers.');
  return v.map((b) => {
    if (typeof b === 'bigint') return Number(BigInt.asUintN(8, b));
    const n = Math.trunc(Number(b));
    if (!Number.isFinite(n)) throw new NodeError(5104, `${String(b)} is not a byte.`);
    return ((n % 256) + 256) % 256;
  });
}

const BYTES: PortDef = { id: 'bytes', label: 'bytes', type: { k: 'array', of: { k: 'u8' } } };

const writeBytes: NodeDef = {
  kind: 'instr.writeBytes', title: 'Write Bytes', category: 'Instruments', aliases: ['write bytes', 'write binary', 'send bytes', 'raw write', ...ALIASES], glyph: 'wB',
  inputs: [SESSION, { id: 'bytes', label: 'bytes', type: { arrayOf: { numeric: true } } }, ERR_IN],
  outputs: [SESSION_OUT, ERR_OUT], effects: 'instrument',
  doc: 'Sends a list of bytes to the instrument exactly as they are, with no termination added. Each number is cut to a whole number and reduced to 0 to 255 first, so -1 is sent as 255. Use it for binary protocols and for downloading binary data such as an arbitrary waveform.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5104, chain(i), async () => {
    const id = sid(i);
    const bytes = asBytes(i.bytes);
    await io(id, () => binaryPool(ctx, 'Write Bytes').writeBytes(id, bytes, ctx.signal));
    return chain(i);
  }),
};

const readBytes: NodeDef = {
  kind: 'instr.readBytes', title: 'Read Bytes', category: 'Instruments', aliases: ['read bytes', 'read binary', 'receive bytes', 'raw read', ...ALIASES], glyph: 'rB',
  inputs: [SESSION, { id: 'count', label: 'count', type: { k: 'u32' } }, ERR_IN],
  outputs: [SESSION_OUT, BYTES, ERR_OUT], effects: 'instrument',
  doc: 'Reads exactly count bytes from the instrument as a list of numbers from 0 to 255. The termination does not end this read, so a line feed inside binary data is kept. When the bytes do not all come within the session timeout, the list is empty and error out says so; the bytes that did come stay for the next read.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5104, { ...chain(i), bytes: [] }, async () => {
    const id = sid(i);
    const count = Number(i.count ?? 0);
    if (!Number.isInteger(count) || count < 0) throw new NodeError(5104, `Read Bytes needs a whole number count, got ${String(i.count)}.`);
    const got = await io(id, () => binaryPool(ctx, 'Read Bytes').readBytes(id, count, ctx.signal));
    return { ...chain(i), bytes: [...got] };
  }),
};

const blockCfg = z.object({
  type: z.enum(BINARY_ELEMENT_TYPES as unknown as [BinaryElementType, ...BinaryElementType[]]).default('u8'),
  byteOrder: z.enum(['big', 'little']).default('big'),
});
type BlockCfg = z.infer<typeof blockCfg>;

const readBlock: NodeDef<BlockCfg> = {
  kind: 'instr.readBlock', title: 'Read Binary Block', category: 'Instruments', glyph: '#B',
  aliases: ['read binary block', 'ieee 488.2 block', 'definite length block', 'waveform', 'curve', 'wav:data', 'binblock', ...ALIASES],
  inputs: [SESSION, { id: 'command', label: 'command', type: S, optional: true, default: '' }, ERR_IN],
  outputs: [SESSION_OUT, { id: 'values', label: 'values', type: { k: 'array', of: { k: 'f64' } } }, ERR_OUT], effects: 'instrument', config: blockCfg,
  doc: 'Reads one IEEE 488.2 binary block, the form instruments use for waveforms and other bulk data: #, a digit n, n digits of length, then the data (definite length), or #0 then the data up to the termination (indefinite length). When command is set it is sent first, so CURVe? or WAV:DATA? and the read are one step. The data is split into elements of the chosen type (u8, i8, u16, i16, i32, f32 or f64) in the chosen byte order (big endian, most significant byte first, is the IEEE 488.2 default) and returned as numbers. Scale them with the instrument\'s preamble values. Text before the # is skipped and the termination after the block is dropped.',
  evaluate: (i, ctx, cfg) => guarded(i, ctx.signal, 5104, { ...chain(i), values: [] }, async () => {
    const id = sid(i);
    const pool = binaryPool(ctx, 'Read Binary Block');
    const command = String(i.command ?? '');
    if (command) await io(id, () => ctx.sessions.write(id, command, ctx.signal));
    const data = await io(id, () => pool.readBlock(id, ctx.signal));
    const type = cfg?.type ?? 'u8';
    try {
      return { ...chain(i), values: decodeBinary(data, type, cfg?.byteOrder ?? 'big') };
    } catch (e) {
      throw new NodeError(5104, e instanceof Error ? e.message : String(e));
    }
  }),
};

export function registerInstruments(reg: NodeRegistry): void {
  for (const d of [open, openSerial, write, read, query, queryNumber, clear, close, find, writeBytes, readBytes, readBlock]) reg.register(d);
}
