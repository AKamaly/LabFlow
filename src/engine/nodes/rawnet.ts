// Raw TCP and UDP nodes: connect, listen, write, read and close plain sockets for devices and services with their own
// protocols. Each socket lives in the run's handle table, so a run that ends or aborts closes what it opened.
import { z } from 'zod';
import { RawTcpConnection, RawTcpListener, RawUdpSocket, type RawReadMode } from '../../io/net/raw';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { dropHandle, getHandle, putHandle } from './handles';

const REF = { k: 'session' } as const;
const S = { k: 'string' } as const;
const U32 = { k: 'u32' } as const;
const BOOL = { k: 'bool' } as const;
const BYTES_OUT: PortDef = { id: 'bytes', label: 'bytes', type: { k: 'array', of: { k: 'u8' } } };
const TEXT_IN: PortDef = { id: 'text', label: 'text', type: S, optional: true, default: '' };
const BYTES_IN: PortDef = { id: 'bytes', label: 'bytes', type: { arrayOf: { numeric: true } }, optional: true, default: [] };

/** Text (as UTF-8) followed by the bytes, each number reduced to 0 to 255. */
function payload(text: unknown, bytes: unknown): Buffer {
  const list = Array.isArray(bytes) ? bytes : [];
  const tail = Buffer.from(list.map((b) => {
    if (typeof b === 'bigint') return Number(BigInt.asUintN(8, b));
    const n = Math.trunc(Number(b));
    if (!Number.isFinite(n)) throw new Error(`${String(b)} is not a byte.`);
    return ((n % 256) + 256) % 256;
  }));
  return Buffer.concat([Buffer.from(String(text ?? ''), 'utf8'), tail]);
}

const decode = (b: Buffer) => new TextDecoder('utf-8').decode(b);

function port(v: unknown, allowZero: boolean): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < (allowZero ? 0 : 1) || n > 65535) throw new Error(`Port ${String(v)} is out of range (${allowZero ? 0 : 1} to 65535).`);
  return n;
}

function timeout(v: unknown, dflt: number): number {
  const n = Number(v ?? dflt);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Timeout ${String(v)} is not a number of milliseconds.`);
  return n;
}

const tcp = (id: unknown) => getHandle<RawTcpConnection>('tcp', id);

// ---- TCP -------------------------------------------------------------------

const tcpOpen: NodeDef = {
  kind: 'tcp.open', title: 'TCP Open Connection', category: 'Program', aliases: ['tcp connect', 'open tcp', 'socket', 'raw socket', 'tcp client'], glyph: 'TCP',
  inputs: [
    { id: 'host', label: 'host', type: S },
    { id: 'port', label: 'port', type: U32 },
    { id: 'timeoutMs', label: 'timeout (ms)', type: U32, optional: true, default: 5000 },
  ],
  outputs: [{ id: 'connection', label: 'connection', type: REF }], effects: 'io',
  doc: 'Opens a raw TCP connection to host and port and gives a connection reference for TCP Write, TCP Read and TCP Close. Bytes go both ways exactly as sent, with no framing. For instruments that speak SCPI over a socket, Open Instrument with TCPIP0::host::port::SOCKET is simpler. The run closes the connection when it ends if TCP Close did not.',
  evaluate: async (i, ctx) => {
    const host = String(i.host ?? '').trim();
    if (!host) throw new Error('TCP Open Connection needs a host.');
    const c = await RawTcpConnection.connect(host, port(i.port, false), { timeoutMs: timeout(i.timeoutMs, 5000), signal: ctx.signal });
    return { connection: putHandle('tcp', ctx.runId, c, () => c.close()) };
  },
};

const tcpListen: NodeDef = {
  kind: 'tcp.listen', title: 'TCP Listen', category: 'Program', aliases: ['tcp server', 'listen', 'tcp listener', 'accept'], glyph: 'TL',
  inputs: [
    { id: 'port', label: 'port', type: U32, optional: true, default: 0 },
    { id: 'host', label: 'host', type: S, optional: true, default: '127.0.0.1' },
  ],
  outputs: [{ id: 'listener', label: 'listener', type: REF }, { id: 'port', label: 'port', type: U32 }], effects: 'io',
  doc: 'Starts listening for TCP connections on a port and gives a listener reference for TCP Wait on Listener. Port 0 picks a free port; the port output says which. The host is the address to listen on: 127.0.0.1 (the default) accepts only programs on this computer, 0.0.0.0 accepts any computer that can reach this one, so use it only on a network you trust. The run stops listening when it ends.',
  evaluate: async (i, ctx) => {
    const l = await RawTcpListener.listen(String(i.host ?? '127.0.0.1').trim() || '127.0.0.1', port(i.port ?? 0, true));
    return { listener: putHandle('tcpListener', ctx.runId, l, () => l.close()), port: l.port };
  },
};

const tcpWait: NodeDef = {
  kind: 'tcp.wait', title: 'TCP Wait on Listener', category: 'Program', aliases: ['wait on listener', 'accept connection', 'tcp accept'], glyph: 'TW',
  inputs: [{ id: 'listener', label: 'listener', type: REF }, { id: 'timeoutMs', label: 'timeout (ms)', type: U32, optional: true, default: 10000 }],
  outputs: [
    { id: 'listener', label: 'listener', type: REF },
    { id: 'connection', label: 'connection', type: REF },
    { id: 'remote', label: 'remote address', type: S },
    { id: 'timedOut', label: 'timed out', type: BOOL },
  ], effects: 'io',
  doc: 'Waits for the next connection on a listener and gives its connection reference and the remote address (host:port). When nobody connects within the timeout, timed out is true and the connection is empty. Call it in a loop to serve several clients one after another.',
  evaluate: async (i, ctx) => {
    const l = getHandle<RawTcpListener>('tcpListener', i.listener);
    const c = await l.accept(timeout(i.timeoutMs, 10000), ctx.signal);
    if (!c) return { listener: i.listener, connection: '', remote: '', timedOut: true };
    return { listener: i.listener, connection: putHandle('tcp', ctx.runId, c, () => c.close()), remote: c.remote, timedOut: false };
  },
};

const tcpWrite: NodeDef = {
  kind: 'tcp.write', title: 'TCP Write', category: 'Program', aliases: ['tcp send', 'socket write', 'send bytes'], glyph: 'TWr',
  inputs: [{ id: 'connection', label: 'connection', type: REF }, TEXT_IN, BYTES_IN],
  outputs: [{ id: 'connection', label: 'connection', type: REF }], effects: 'io',
  doc: 'Sends text (as UTF-8) and then bytes on a TCP connection, exactly as given: no line ending is added, so put one in the text when the other side expects it. Each byte is reduced to 0 to 255 first.',
  evaluate: async (i) => {
    await tcp(i.connection).write(payload(i.text, i.bytes));
    return { connection: i.connection };
  },
};

const readCfg = z.object({ mode: z.enum(['line', 'bytes', 'immediate']).default('line') });

const tcpRead: NodeDef<z.infer<typeof readCfg>> = {
  kind: 'tcp.read', title: 'TCP Read', category: 'Program', aliases: ['tcp receive', 'socket read', 'read line', 'read bytes'], glyph: 'TRd',
  inputs: [
    { id: 'connection', label: 'connection', type: REF },
    { id: 'count', label: 'count', type: U32, optional: true, default: 1 },
    { id: 'terminator', label: 'terminator', type: S, optional: true, default: '\n' },
    { id: 'timeoutMs', label: 'timeout (ms)', type: U32, optional: true, default: 5000 },
  ],
  outputs: [
    { id: 'connection', label: 'connection', type: REF },
    { id: 'text', label: 'text', type: S },
    BYTES_OUT,
    { id: 'timedOut', label: 'timed out', type: BOOL },
    { id: 'closed', label: 'closed', type: BOOL },
  ], config: readCfg, effects: 'io',
  doc: 'Reads from a TCP connection. Mode line (the default) reads up to the terminator and returns the line without it; mode bytes reads exactly count bytes; mode immediate returns whatever has arrived, at least one byte and at most count. The data comes out both as text (UTF-8) and as bytes. When the data does not come within the timeout, timed out is true and nothing is taken: what did arrive stays for the next read. Closed is true when the other side closed the connection; the rest of its data comes with it.',
  evaluate: async (i, ctx, cfg) => {
    const mode: RawReadMode = cfg.mode === 'bytes' ? { kind: 'bytes', count: Number(i.count ?? 1) }
      : cfg.mode === 'immediate' ? { kind: 'immediate', max: Number(i.count ?? 1) || 1 }
        : { kind: 'line', terminator: String(i.terminator ?? '\n') };
    const r = await tcp(i.connection).read(mode, timeout(i.timeoutMs, 5000), ctx.signal);
    return { connection: i.connection, text: decode(r.data), bytes: [...r.data], timedOut: r.timedOut, closed: r.closed };
  },
};

const tcpClose: NodeDef = {
  kind: 'tcp.close', title: 'TCP Close', category: 'Program', aliases: ['tcp disconnect', 'close socket', 'close listener'], glyph: 'TX',
  inputs: [{ id: 'connection', label: 'connection or listener', type: REF }], outputs: [], effects: 'io',
  doc: 'Closes a TCP connection or stops a listener. Closing one that is already closed does nothing.',
  evaluate: async (i) => {
    const id = String(i.connection ?? '');
    await dropHandle(id.startsWith('tcpListener:') ? 'tcpListener' : 'tcp', id);
    return {};
  },
};

// ---- UDP -------------------------------------------------------------------

const udpCfg = z.object({ broadcast: z.boolean().default(false) });

const udpOpen: NodeDef<z.infer<typeof udpCfg>> = {
  kind: 'udp.open', title: 'UDP Open', category: 'Program', aliases: ['udp', 'datagram', 'open udp', 'udp socket'], glyph: 'UDP',
  inputs: [
    { id: 'port', label: 'local port', type: U32, optional: true, default: 0 },
    { id: 'host', label: 'local address', type: S, optional: true, default: '0.0.0.0' },
  ],
  outputs: [{ id: 'udp', label: 'udp', type: REF }, { id: 'port', label: 'port', type: U32 }], config: udpCfg, effects: 'io',
  doc: 'Opens a UDP socket on a local port for UDP Write and UDP Read. Port 0 picks a free port; the port output says which. The local address 0.0.0.0 (the default) receives on every network interface; 127.0.0.1 receives only from this computer. Turn on broadcast to send to a broadcast address. The run closes the socket when it ends.',
  evaluate: async (i, ctx, cfg) => {
    const u = await RawUdpSocket.open(String(i.host ?? '0.0.0.0').trim(), port(i.port ?? 0, true), { broadcast: cfg.broadcast });
    return { udp: putHandle('udp', ctx.runId, u, () => u.close()), port: u.port };
  },
};

const udpWrite: NodeDef = {
  kind: 'udp.write', title: 'UDP Write', category: 'Program', aliases: ['udp send', 'send datagram'], glyph: 'UWr',
  inputs: [{ id: 'udp', label: 'udp', type: REF }, { id: 'host', label: 'host', type: S }, { id: 'port', label: 'port', type: U32 }, TEXT_IN, BYTES_IN],
  outputs: [{ id: 'udp', label: 'udp', type: REF }], effects: 'io',
  doc: 'Sends one datagram to host and port: the text (as UTF-8) followed by the bytes. UDP does not confirm delivery, so a datagram can be lost without an error.',
  evaluate: async (i) => {
    const host = String(i.host ?? '').trim();
    if (!host) throw new Error('UDP Write needs a host.');
    await getHandle<RawUdpSocket>('udp', i.udp).send(payload(i.text, i.bytes), host, port(i.port, false));
    return { udp: i.udp };
  },
};

const udpRead: NodeDef = {
  kind: 'udp.read', title: 'UDP Read', category: 'Program', aliases: ['udp receive', 'receive datagram'], glyph: 'URd',
  inputs: [{ id: 'udp', label: 'udp', type: REF }, { id: 'timeoutMs', label: 'timeout (ms)', type: U32, optional: true, default: 5000 }],
  outputs: [
    { id: 'udp', label: 'udp', type: REF },
    { id: 'text', label: 'text', type: S },
    BYTES_OUT,
    { id: 'host', label: 'from host', type: S },
    { id: 'port', label: 'from port', type: U32 },
    { id: 'timedOut', label: 'timed out', type: BOOL },
  ], effects: 'io',
  doc: 'Reads the oldest datagram that has arrived and not been read, as text (UTF-8) and bytes, with the host and port it came from. When none arrives within the timeout, timed out is true and the outputs are empty.',
  evaluate: async (i, ctx) => {
    const d = await getHandle<RawUdpSocket>('udp', i.udp).receive(timeout(i.timeoutMs, 5000), ctx.signal);
    if (!d) return { udp: i.udp, text: '', bytes: [], host: '', port: 0, timedOut: true };
    return { udp: i.udp, text: decode(d.data), bytes: [...d.data], host: d.host, port: d.port, timedOut: false };
  },
};

const udpClose: NodeDef = {
  kind: 'udp.close', title: 'UDP Close', category: 'Program', aliases: ['close udp'], glyph: 'UX',
  inputs: [{ id: 'udp', label: 'udp', type: REF }], outputs: [], effects: 'io',
  doc: 'Closes a UDP socket. Closing one that is already closed does nothing.',
  evaluate: async (i) => {
    await dropHandle('udp', i.udp);
    return {};
  },
};

export function registerRawNet(reg: NodeRegistry): void {
  for (const d of [tcpOpen, tcpListen, tcpWait, tcpWrite, tcpRead, tcpClose, udpOpen, udpWrite, udpRead, udpClose]) reg.register(d);
}
