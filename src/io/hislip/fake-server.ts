// Test support: a fake HiSLIP server on localhost. Not used by the app.

import net from 'node:net';
import { MessageReader, MessageType as T, encodeMessage, type Message } from './message';

export interface FakeHislipOptions {
  /** Command text (trimmed) to reply text. `*IDN?` is answered by default. */
  responses?: Record<string, string>;
  /** Server maximum message size sent in AsyncMaximumMessageSizeResponse. Default 1 MiB. */
  maxMessageSize?: number;
  /** Replies are cut into Data messages of this many bytes, then a DataEnd. Default: one DataEnd. */
  replyChunk?: number;
  sessionId?: number;
  /** Answer Initialize with FatalError of this code. */
  refuseInit?: number;
  /** Set the initial-encryption bit in InitializeResponse. */
  initialEncryption?: boolean;
}

export interface LoggedMessage { channel: 'sync' | 'async' | 'unknown'; type: number; control: number; param: number; payload: string }

export interface FakeHislip {
  port: number;
  log: LoggedMessage[];
  socketClosedAt: number[];
  close(): Promise<void>;
}

const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };

export async function startFakeHislip(opts: FakeHislipOptions = {}): Promise<FakeHislip> {
  const responses: Record<string, string> = { '*IDN?': 'LabFlow,FAKE-HISLIP,0,1.0\n', ...opts.responses };
  const sessionId = opts.sessionId ?? 0x2a;
  const log: LoggedMessage[] = [];
  const socketClosedAt: number[] = [];
  const sockets = new Set<net.Socket>();
  let input = '';

  const srv = net.createServer((sock) => {
    sockets.add(sock);
    let channel: LoggedMessage['channel'] = 'unknown';
    const reader = new MessageReader();
    sock.on('error', () => {});
    sock.on('close', () => { sockets.delete(sock); socketClosedAt.push(Date.now()); });
    const send = (type: number, control: number, param: number, payload?: Uint8Array) => {
      if (!sock.destroyed) sock.write(encodeMessage(type, control, param, payload));
    };
    const reply = (text: string, id: number) => {
      const data = Buffer.from(text, 'latin1');
      const chunk = opts.replyChunk ?? data.length;
      let off = 0;
      while (data.length - off > chunk) { send(T.Data, 0, id, data.subarray(off, off + chunk)); off += chunk; }
      send(T.DataEnd, 0, id, data.subarray(off));
    };
    const handle = (m: Message) => {
      if (m.type === T.Initialize) channel = 'sync';
      if (m.type === T.AsyncInitialize) channel = 'async';
      log.push({ channel, type: m.type, control: m.control, param: m.param, payload: Buffer.from(m.payload).toString('latin1') });
      switch (m.type) {
        case T.Initialize:
          if (opts.refuseInit !== undefined) { send(T.FatalError, opts.refuseInit, 0, Buffer.from('busy')); sock.end(); return; }
          send(T.InitializeResponse, opts.initialEncryption ? 0x04 : 0, (0x0100 << 16) | sessionId);
          return;
        case T.AsyncInitialize:
          send(T.AsyncInitializeResponse, 0, 0x464b /* 'FK' */);
          return;
        case T.AsyncMaximumMessageSize:
          send(T.AsyncMaximumMessageSizeResponse, 0, 0, u64(opts.maxMessageSize ?? 1 << 20));
          return;
        case T.Data:
          input += Buffer.from(m.payload).toString('latin1');
          return;
        case T.DataEnd: {
          input += Buffer.from(m.payload).toString('latin1');
          const cmd = input.trim();
          input = '';
          if (cmd === 'ERR') { send(T.Error, 1, 0, Buffer.from('type 99')); return; }
          if (cmd === 'FATAL') { send(T.FatalError, 1, 0); setTimeout(() => sock.end(), 5); return; }
          if (responses[cmd] !== undefined) reply(responses[cmd], m.param);
          return;
        }
        case T.AsyncDeviceClear:
          send(T.AsyncDeviceClearAcknowledge, 0, 0);
          return;
        case T.DeviceClearComplete:
          input = '';
          send(T.DeviceClearAcknowledge, m.control, 0);
          return;
        default:
          send(T.Error, 1, 0);
      }
    };
    sock.on('data', (d) => { for (const m of reader.push(d)) handle(m); });
  });
  await new Promise<void>((res) => srv.listen(0, '127.0.0.1', res));
  return {
    port: (srv.address() as net.AddressInfo).port,
    log,
    socketClosedAt,
    close: () => new Promise((res) => { for (const s of sockets) s.destroy(); srv.close(() => res()); }),
  };
}
