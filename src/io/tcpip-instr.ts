// Parser for LAN instrument resource strings that use VXI-11 or HiSLIP:
//   TCPIP[n]::host::INSTR                    VXI-11, device inst0
//   TCPIP[n]::host::<lan device>::INSTR      VXI-11, e.g. inst1 or gpib0,7
//   TCPIP[n]::host::hislipN[,port]::INSTR    HiSLIP, port 4880 by default
// IPv6 hosts are written in brackets: TCPIP0::[fe80::1]::INSTR.
// Raw sockets (::SOCKET) are not handled here; resource.ts owns those.

import type { ResourceAddress, Transport } from './contracts';

export const HISLIP_DEFAULT_PORT = 4880;

export type TcpipInstrAddress = Extract<ResourceAddress, { kind: 'vxi11' | 'hislip' }>;

const LAN_DEVICE = /^[a-z][a-z0-9_]*(,[0-9]+(,[0-9]+)?)?$/;

export function parseTcpipInstr(s: string): TcpipInstrAddress | { error: string } {
  const notOurs = { error: `Not a TCPIP INSTR resource: ${s}` };
  const head = /^TCPIP(\d*)::/i.exec(s);
  if (!head) return notOurs;
  const board = head[1] ? Number(head[1]) : 0;
  let rest = s.slice(head[0].length);

  let host: string;
  if (rest.startsWith('[')) {
    const close = rest.indexOf(']');
    if (close < 0 || rest.slice(close + 1, close + 3) !== '::') return notOurs;
    host = rest.slice(1, close);
    rest = rest.slice(close + 3);
  } else {
    const sep = rest.indexOf('::');
    if (sep < 0) return notOurs;
    host = rest.slice(0, sep);
    rest = rest.slice(sep + 2);
  }

  const parts = rest.split('::');
  if (parts[parts.length - 1].toUpperCase() !== 'INSTR' || parts.length > 2) return notOurs;
  if (!host) return { error: `Missing host in ${s}` };

  const name = parts.length === 2 ? parts[0].toLowerCase() : 'inst0';
  if (name.startsWith('hislip')) {
    const m = /^(hislip\d+)(?:,(.*))?$/.exec(name);
    if (!m) return { error: `Bad device name '${parts[0]}' in ${s}` };
    let port = HISLIP_DEFAULT_PORT;
    if (m[2] !== undefined) {
      if (!/^\d+$/.test(m[2])) return { error: `Bad HiSLIP port in ${s}` };
      port = Number(m[2]);
      if (port < 1 || port > 65535) return { error: `Bad HiSLIP port in ${s}` };
    }
    return { kind: 'hislip', board, host, subAddress: m[1], port };
  }
  if (!LAN_DEVICE.test(name)) return { error: `Bad device name '${parts[0]}' in ${s}` };
  return { kind: 'vxi11', board, host, device: name };
}

export function formatTcpipInstr(a: TcpipInstrAddress): string {
  const host = a.host.includes(':') ? `[${a.host}]` : a.host;
  if (a.kind === 'vxi11') return `TCPIP${a.board}::${host}::${a.device}::INSTR`;
  const port = a.port === HISLIP_DEFAULT_PORT ? '' : `,${a.port}`;
  return `TCPIP${a.board}::${host}::${a.subAddress}${port}::INSTR`;
}

/** A transport that can also be torn down at once (both VXI-11 and HiSLIP give one). */
export type AbortableTransport = Transport & { abort(): void };

/**
 * Opens the transport a parsed TCPIP INSTR address names. `portmapperPort` exists for tests;
 * real VXI-11 instruments always use 111. The clients load lazily, so resource.ts can use the
 * parser without pulling in any socket code.
 */
export async function openTcpipInstr(
  a: TcpipInstrAddress,
  opts: { timeoutMs: number; signal?: AbortSignal; portmapperPort?: number },
): Promise<AbortableTransport> {
  if (a.kind === 'vxi11') {
    const { openVxi11 } = await import('./vxi11/client');
    return openVxi11({ host: a.host, device: a.device, timeoutMs: opts.timeoutMs, signal: opts.signal, portmapperPort: opts.portmapperPort });
  }
  const { openHislip } = await import('./hislip/client');
  return openHislip({ host: a.host, port: a.port, subAddress: a.subAddress, timeoutMs: opts.timeoutMs, signal: opts.signal });
}
