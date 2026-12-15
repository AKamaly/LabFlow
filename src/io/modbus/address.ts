// Resource strings for Modbus.
//   MODBUS-TCP::host[::port]::unit          port defaults to 502
//   MODBUS-RTU::/dev/cu.x::baud::unit[::parity=none|even|odd]   8N1 unless parity says otherwise
// resource.ts routes MODBUS-* strings here. It returns null when the string is
// not a Modbus resource, and throws a plain message when it is one but malformed.

import type { ResourceAddress } from '../contracts';

export type ModbusAddress = Extract<ResourceAddress, { kind: 'modbus-tcp' | 'modbus-rtu' }>;
export type Parity = Extract<ModbusAddress, { kind: 'modbus-rtu' }>['parity'];

export const isModbusResource = (s: string): boolean => /^MODBUS-(TCP|RTU)::/i.test(s.trim());

function int(text: string, what: string, min: number, max: number): number {
  if (!/^\d+$/.test(text)) throw new Error(`Modbus ${what} "${text}" is not a whole number.`);
  const n = Number(text);
  if (n < min || n > max) throw new Error(`Modbus ${what} ${n} is outside ${min} to ${max}.`);
  return n;
}

export function parseModbusResource(resource: string, opts: { parity?: string } = {}): ModbusAddress | null {
  const parts = resource.trim().split('::');
  const head = parts[0].toUpperCase();
  if (head !== 'MODBUS-TCP' && head !== 'MODBUS-RTU') return null;
  const rest = parts.slice(1);
  if (head === 'MODBUS-TCP') {
    if (rest.length < 2 || rest.length > 3 || !rest[0]) throw new Error('A Modbus TCP resource looks like MODBUS-TCP::host::unit or MODBUS-TCP::host::port::unit.');
    const portText = rest.length === 3 ? rest[1].replace(/^port=/i, '') : '502';
    return { kind: 'modbus-tcp', host: rest[0], port: int(portText, 'port', 1, 65535), unit: int(rest[rest.length - 1], 'unit', 0, 255) };
  }
  let parity: string = opts.parity ?? 'none';
  const extra = rest.length === 4 ? rest[3] : undefined;
  if (rest.length < 3 || rest.length > 4 || !rest[0]) throw new Error('A Modbus RTU resource looks like MODBUS-RTU::/dev/cu.x::baud::unit.');
  if (extra !== undefined) {
    const m = /^parity=(none|even|odd)$/i.exec(extra);
    if (!m) throw new Error(`Modbus RTU option "${extra}" is not recognised. Use parity=none, parity=even or parity=odd.`);
    parity = m[1];
  }
  parity = parity.toLowerCase();
  if (parity !== 'none' && parity !== 'even' && parity !== 'odd') throw new Error(`Modbus parity "${parity}" must be none, even or odd.`);
  return { kind: 'modbus-rtu', path: rest[0], baud: int(rest[1], 'baud rate', 50, 4_000_000), unit: int(rest[2], 'unit', 0, 255), parity: parity as Parity };
}
