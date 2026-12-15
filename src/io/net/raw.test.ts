import net from 'node:net';
import dgram from 'node:dgram';
import { afterEach, describe, expect, it } from 'vitest';
import { RawTcpConnection, RawTcpListener, RawUdpSocket } from './raw';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** A local server that runs `onConn` for each client. */
async function server(onConn: (s: net.Socket) => void): Promise<number> {
  const srv = net.createServer((s) => { s.on('error', () => {}); onConn(s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  cleanups.push(() => new Promise<void>((r) => srv.close(() => r())));
  return (srv.address() as net.AddressInfo).port;
}

describe('raw TCP client', () => {
  it('writes bytes as they are and reads lines, exact byte counts and whatever is there', async () => {
    const got: Buffer[] = [];
    const port = await server((s) => {
      s.on('data', (d) => {
        got.push(d);
        // Answer in pieces: a line split across writes, then binary bytes holding a line feed.
        s.write('HEL');
        setTimeout(() => s.write(Buffer.concat([Buffer.from('LO\r\n'), Buffer.from([0x00, 0x0a, 0xff, 0x41])])), 10);
      });
    });
    const c = await RawTcpConnection.connect('127.0.0.1', port, { timeoutMs: 1000 });
    cleanups.push(() => c.close());
    await c.write(Buffer.from([0x01, 0xff, 0x0a]));
    const line = await c.read({ kind: 'line', terminator: '\r\n' }, 1000);
    expect(line).toEqual({ data: Buffer.from('HELLO'), timedOut: false, closed: false });
    const bytes = await c.read({ kind: 'bytes', count: 3 }, 1000);
    expect([...bytes.data]).toEqual([0x00, 0x0a, 0xff]);
    const rest = await c.read({ kind: 'immediate', max: 100 }, 1000);
    expect(rest.data.toString()).toBe('A');
    expect(Buffer.concat(got)).toEqual(Buffer.from([0x01, 0xff, 0x0a]));
  });

  it('a timeout takes nothing, and what came stays for the next read', async () => {
    let sock!: net.Socket;
    const port = await server((s) => { sock = s; s.write('abc'); });
    const c = await RawTcpConnection.connect('127.0.0.1', port, { timeoutMs: 1000 });
    cleanups.push(() => c.close());
    expect(await c.read({ kind: 'line', terminator: '\n' }, 60)).toEqual({ data: Buffer.alloc(0), timedOut: true, closed: false });
    expect(await c.read({ kind: 'bytes', count: 5 }, 30)).toMatchObject({ timedOut: true });
    sock.write('d\n');
    expect((await c.read({ kind: 'line', terminator: '\n' }, 1000)).data.toString()).toBe('abcd');
  });

  it('reports the peer closing, with the data it sent before', async () => {
    const port = await server((s) => s.end('bye'));
    const c = await RawTcpConnection.connect('127.0.0.1', port, { timeoutMs: 1000 });
    cleanups.push(() => c.close());
    const r = await c.read({ kind: 'line', terminator: '\n' }, 1000);
    expect(r).toEqual({ data: Buffer.from('bye'), timedOut: false, closed: true });
    expect(await c.read({ kind: 'bytes', count: 1 }, 1000)).toEqual({ data: Buffer.alloc(0), timedOut: false, closed: true });
  });

  it('a refused connection is a clear error', async () => {
    const port = await server(() => {});
    cleanups.splice(0).forEach((c) => void c());
    await new Promise((r) => setTimeout(r, 20));
    await expect(RawTcpConnection.connect('127.0.0.1', port, { timeoutMs: 1000 })).rejects.toThrow(`Could not connect to 127.0.0.1:${port}`);
  });

  it('an abort ends a waiting read at once', async () => {
    const port = await server(() => {});
    const c = await RawTcpConnection.connect('127.0.0.1', port, { timeoutMs: 1000 });
    cleanups.push(() => c.close());
    const ac = new AbortController();
    const p = c.read({ kind: 'line', terminator: '\n' }, 10_000, ac.signal);
    setTimeout(() => ac.abort(), 10);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('raw TCP listener', () => {
  it('accepts a client, talks both ways, and times out when nobody connects', async () => {
    const l = await RawTcpListener.listen('127.0.0.1', 0);
    cleanups.push(() => l.close());
    expect(l.port).toBeGreaterThan(0);
    expect(await l.accept(30)).toBeNull();
    const client = net.createConnection({ host: '127.0.0.1', port: l.port });
    client.on('error', () => {});
    cleanups.push(() => void client.destroy());
    const conn = await l.accept(1000);
    expect(conn).not.toBeNull();
    cleanups.push(() => conn!.close());
    client.write('PING\n');
    expect((await conn!.read({ kind: 'line', terminator: '\n' }, 1000)).data.toString()).toBe('PING');
    const echoed = new Promise<string>((r) => client.once('data', (d) => r(d.toString())));
    await conn!.write(Buffer.from('PONG\n'));
    expect(await echoed).toBe('PONG\n');
  });

  it('a port in use is a clear error', async () => {
    const l = await RawTcpListener.listen('127.0.0.1', 0);
    cleanups.push(() => l.close());
    await expect(RawTcpListener.listen('127.0.0.1', l.port)).rejects.toThrow(`Cannot listen on 127.0.0.1:${l.port}`);
  });
});

describe('raw UDP', () => {
  it('sends and receives datagrams with the sender address, and times out with nothing', async () => {
    const a = await RawUdpSocket.open('127.0.0.1', 0);
    const b = await RawUdpSocket.open('127.0.0.1', 0);
    cleanups.push(() => a.close(), () => b.close());
    expect(await b.receive(20)).toBeNull();
    await a.send(Buffer.from([0x00, 0xff, 0x0a]), '127.0.0.1', b.port);
    await a.send(Buffer.from('second'), '127.0.0.1', b.port);
    const d1 = await b.receive(1000);
    expect(d1).toEqual({ data: Buffer.from([0x00, 0xff, 0x0a]), host: '127.0.0.1', port: a.port });
    expect((await b.receive(1000))!.data.toString()).toBe('second');
  });

  it('talks to a plain dgram peer', async () => {
    const peer = dgram.createSocket('udp4');
    await new Promise<void>((r) => peer.bind(0, '127.0.0.1', () => r()));
    cleanups.push(() => new Promise<void>((r) => peer.close(() => r())));
    peer.on('message', (m, ri) => peer.send(Buffer.from(m.toString().toUpperCase()), ri.port, ri.address));
    const u = await RawUdpSocket.open('127.0.0.1', 0);
    cleanups.push(() => u.close());
    await u.send(Buffer.from('hi'), '127.0.0.1', peer.address().port);
    expect((await u.receive(1000))!.data.toString()).toBe('HI');
    await expect(u.send(Buffer.from('x'), '127.0.0.1', 0)).rejects.toThrow('Port 0 is out of range (1 to 65535).');
  });
});
