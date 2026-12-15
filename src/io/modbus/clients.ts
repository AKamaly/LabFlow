// Registry of open Modbus clients, keyed by session id. mb.open fills it, the other mb.* nodes read it.
import { parseModbusResource } from './address';
import { DEFAULT_MODBUS_TIMEOUT_MS, type ModbusClient, type ModbusOpts } from './client';
import { ModbusRtuClient, type PortFactory } from './rtu';
import { ModbusTcpClient, type SocketFactory } from './tcp';

// Each client remembers the run that opened it, so a run ending closes only its own (I4).
const clients = new Map<string, { client: ModbusClient; runId?: string }>();
let counter = 0;

export interface ModbusTransports { socket?: SocketFactory; port?: PortFactory }
let transports: ModbusTransports = {};
/** Tests inject a fake socket or serial port here. Pass {} to restore the real ones. */
export function setModbusTransports(t: ModbusTransports): void {
  transports = t;
}

/** Registers an open client and gives its session id. `runId` is the run that owns it (closed when that run ends). */
export function registerClient(client: ModbusClient, runId?: string): string {
  const id = `modbus-${++counter}`;
  clients.set(id, { client, runId });
  return id;
}

export function getClient(id: string): ModbusClient {
  const c = clients.get(id);
  if (!c) throw new Error(`Modbus session "${id}" is not open. Wire the session from Modbus Open.`);
  return c.client;
}

export async function closeClient(id: string): Promise<void> {
  const c = clients.get(id);
  if (!c) return;
  clients.delete(id);
  await c.client.close();
}

/** Closes every client (app shutdown, or a cleanup with no run id). */
export async function closeAllClients(): Promise<void> {
  const all = [...clients.keys()];
  await Promise.all(all.map((id) => closeClient(id)));
}

/** Closes the clients one run opened, and leaves other runs' clients open. */
export async function closeRunClients(runId: string): Promise<void> {
  const mine = [...clients].filter(([, c]) => c.runId === runId).map(([id]) => id);
  await Promise.all(mine.map((id) => closeClient(id)));
}

export const openClientCount = (): number => clients.size;

/** Opens a client from a MODBUS-TCP or MODBUS-RTU resource string and registers it. Gives the session id. */
export async function openModbus(resource: string, opts: Partial<ModbusOpts & { parity: string }> = {}, signal?: AbortSignal,
  runId?: string): Promise<string> {
  const addr = parseModbusResource(resource, { parity: opts.parity });
  if (!addr) throw new Error(`"${resource}" is not a Modbus resource. Use MODBUS-TCP::host::unit or MODBUS-RTU::/dev/cu.x::baud::unit.`);
  const o = { timeoutMs: opts.timeoutMs ?? DEFAULT_MODBUS_TIMEOUT_MS };
  const client = addr.kind === 'modbus-tcp'
    ? await ModbusTcpClient.open(addr.host, addr.port, addr.unit, o, transports.socket, signal)
    : await ModbusRtuClient.open(addr.path, addr.baud, addr.unit, addr.parity, o, transports.port);
  return registerClient(client, runId);
}
