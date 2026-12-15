// A fake bridge gateway on localhost for tests. It speaks the JSON-lines protocol in
// bridge/labview-gateway/README.md, with JS functions standing in for VIs. Nothing here talks to LabVIEW.
import net from 'node:net';

export interface FakeVi {
  inputs: { name: string; type: unknown; required?: boolean }[];
  outputs: { name: string; type: unknown }[];
  /** 'hang' never answers until the call is aborted. */
  run(inputs: Record<string, unknown>): { outputs: Record<string, unknown>; error?: { status: boolean; code: number; source: string } } | 'hang';
}

export interface FakeBridgeOpts {
  token: string;
  vis?: Record<string, FakeVi>;
  folders?: Record<string, { name: string; kind: 'vi' | 'folder' | 'other' }[]>;
  protocol?: number;
}

export interface FakeBridge {
  port: number;
  resource: string;
  /** Every request line received, parsed, in order (hello included). */
  received: Record<string, unknown>[];
  aborted: string[];
  /** Drops every open connection without a reply. */
  dropAll(): void;
  close(): Promise<void>;
}

export async function startFakeBridge(opts: FakeBridgeOpts): Promise<FakeBridge> {
  const received: Record<string, unknown>[] = [];
  const aborted: string[] = [];
  const sockets = new Set<net.Socket>();

  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.on('error', () => {});
    let authed = false;
    let buf = '';
    const hanging = new Map<string, true>();
    const send = (m: unknown) => { if (!sock.destroyed) sock.write(`${JSON.stringify(m)}\n`); };
    const fail = (id: unknown, code: string, message: string, lvCode?: number) =>
      send({ id, ok: false, error: lvCode === undefined ? { code, message } : { code, message, lvCode } });

    sock.on('data', (d) => {
      buf += d.toString('utf8');
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        let m: Record<string, any>;
        try {
          m = JSON.parse(line);
        } catch {
          fail(null, 'bad-request', 'Not JSON.');
          continue;
        }
        received.push(m);
        if (!authed) {
          if (m.op !== 'hello') {
            fail(m.id, 'unauthorized', 'Say hello first.');
            sock.end();
            return;
          }
          if (m.token !== opts.token) {
            fail(m.id, 'unauthorized', 'Wrong token.');
            sock.end();
            return;
          }
          authed = true;
          send({ id: m.id, ok: true, result: { server: 'fake-bridge', protocol: opts.protocol ?? 1 } });
          continue;
        }
        switch (m.op) {
          case 'list': {
            const entries = opts.folders?.[m.folder];
            if (!entries) fail(m.id, 'not-found', `No folder ${m.folder}.`);
            else send({ id: m.id, ok: true, result: { entries } });
            break;
          }
          case 'info': {
            const vi = opts.vis?.[m.vi];
            if (!vi) fail(m.id, 'not-found', `No VI at ${m.vi}.`, 7);
            else send({ id: m.id, ok: true, result: { vi: m.vi, inputs: vi.inputs, outputs: vi.outputs } });
            break;
          }
          case 'call': {
            const vi = opts.vis?.[m.vi];
            if (!vi) {
              fail(m.id, 'not-found', `No VI at ${m.vi}.`, 7);
              break;
            }
            const r = vi.run(m.inputs ?? {});
            if (r === 'hang') {
              hanging.set(m.id, true);
              break;
            }
            send({ id: m.id, ok: true, result: { outputs: r.outputs, error: r.error ?? { status: false, code: 0, source: '' } } });
            break;
          }
          case 'abort': {
            aborted.push(m.callId);
            if (hanging.delete(m.callId)) fail(m.callId, 'aborted', 'Aborted.');
            send({ id: m.id, ok: true, result: {} });
            break;
          }
          default:
            fail(m.id, 'unsupported', `Unknown op ${m.op}.`);
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as net.AddressInfo).port;
  return {
    port,
    resource: `LVBRIDGE::127.0.0.1::${port}`,
    received,
    aborted,
    dropAll: () => { for (const s of sockets) s.destroy(); },
    close: () => new Promise<void>((resolve) => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    }),
  };
}
