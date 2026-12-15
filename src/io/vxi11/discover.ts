// Optional VXI-11 discovery: one portmapper GETPORT call for the VXI-11 core channel,
// broadcast over UDP. Every host whose portmapper answers with a non-zero port is listed
// as TCPIP0::<ip>::inst0::INSTR. discover.ts keeps this off unless the user turns it on.

import dgram from 'node:dgram';
import { IPPROTO_TCP, PMAPPROC_GETPORT, PMAP_PORT, PMAP_PROG, PMAP_VERS, decodeReply, encodeCallMessage } from './rpc';
import { concatBytes, encodeU32 } from './xdr';

export interface ProbeOptions {
  /** Broadcast address, default 255.255.255.255. */
  broadcast?: string;
  /** Portmapper port, default 111. */
  port?: number;
  /** How long to collect replies, default 1000 ms. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export function probeVxi11(opts: ProbeOptions = {}): Promise<string[]> {
  const found = new Set<string>();
  return new Promise((resolve) => {
    if (opts.signal?.aborted) return resolve([]);
    const sock = dgram.createSocket('udp4');
    const xid = (Math.random() * 0xffffffff) >>> 0;
    let timer: NodeJS.Timeout | undefined;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', finish);
      try { sock.close(); } catch { /* already closed */ }
      resolve([...found].sort());
    };
    sock.on('error', finish);
    sock.on('message', (msg, rinfo) => {
      try {
        const r = decodeReply(msg);
        if (r.xid !== xid || 'error' in r) return;
        if (r.result.u32() > 0) found.add(`TCPIP0::${rinfo.address}::inst0::INSTR`);
      } catch {
        // not an RPC reply
      }
    });
    opts.signal?.addEventListener('abort', finish, { once: true });
    sock.bind(0, () => {
      if (done) return;
      sock.setBroadcast(true);
      const args = concatBytes([encodeU32(0x0607af), encodeU32(1), encodeU32(IPPROTO_TCP), encodeU32(0)]);
      const msg = encodeCallMessage(xid, PMAP_PROG, PMAP_VERS, PMAPPROC_GETPORT, args);
      sock.send(msg, opts.port ?? PMAP_PORT, opts.broadcast ?? '255.255.255.255');
      timer = setTimeout(finish, opts.timeoutMs ?? 1000);
    });
  });
}
