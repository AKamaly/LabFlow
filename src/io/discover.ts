// Instrument discovery: USBTMC devices, serial ports, LXI and raw-SCPI services on mDNS, and the simulators.
import type { DiscoveredResource } from '../engine/contracts';
import { formatResource } from './resource';
import { calloutPath, classifySerialPort, type SerialPortInfo } from './serial-ports';
import { SIM_DESCRIPTION } from './sim';
import { hasUsbtmcInterface, readUsbStrings, realUsbDevices, type UsbDeviceLike } from './usbtmc';

export type { DiscoveredResource } from '../engine/contracts';

export interface UsbInfo { vid: number; pid: number; serial: string; manufacturer?: string; product?: string }
export type SerialInfo = SerialPortInfo;
export interface MdnsService { name: string; type: string; port: number; addresses: string[]; host?: string }

/** Where discovery looks. Each part can be replaced, for tests or for a narrower scan. */
export interface DiscoverSources {
  usb(): Promise<UsbInfo[]>;
  serial(): Promise<SerialInfo[]>;
  mdns(types: string[], browseMs: number): Promise<MdnsService[]>;
}

export const MDNS_TYPES = ['lxi', 'scpi-raw'];
export const MDNS_BROWSE_MS = 2000;
const SCPI_SOCKET_PORT = 5025;

/** `USB0::0x%04X::0x%04X::<serial>::INSTR`. */
export function usbResource(vid: number, pid: number, serial: string): string {
  return formatResource({ kind: 'usbtmc', vid, pid, serial });
}

/** USB devices with a USBTMC interface. A device whose serial number cannot be read is skipped. */
export async function scanUsb(devices: UsbDeviceLike[]): Promise<UsbInfo[]> {
  const out: UsbInfo[] = [];
  for (const dev of devices) {
    if (!hasUsbtmcInterface(dev)) continue;
    try {
      dev.open();
    } catch {
      continue;
    }
    try {
      const s = await readUsbStrings(dev);
      if (s.serial) {
        out.push({ vid: dev.deviceDescriptor.idVendor, pid: dev.deviceDescriptor.idProduct, serial: s.serial,
          manufacturer: s.manufacturer, product: s.product });
      }
    } finally {
      try { dev.close(); } catch { /* ignore */ }
    }
  }
  return out;
}

async function listSerial(): Promise<SerialInfo[]> {
  const { SerialPort } = await import('serialport');
  return (await SerialPort.list()).map((p) => ({ path: p.path, manufacturer: p.manufacturer, vendorId: p.vendorId, productId: p.productId, pnpId: p.pnpId }));
}

async function browseMdns(types: string[], browseMs: number): Promise<MdnsService[]> {
  const { Bonjour } = await import('bonjour-service');
  const bonjour = new Bonjour();
  const found: MdnsService[] = [];
  const browsers = types.map((type) => bonjour.find({ type, protocol: 'tcp' }, (svc) => {
    found.push({ name: svc.name, type, port: svc.port, addresses: svc.addresses ?? [], host: svc.host });
  }));
  await new Promise((r) => setTimeout(r, browseMs));
  for (const b of browsers) b.stop();
  bonjour.destroy();
  return found;
}

export const defaultSources: DiscoverSources = {
  usb: async () => scanUsb(await realUsbDevices()),
  serial: listSerial,
  mdns: browseMdns,
};

const quiet = <T>(p: Promise<T[]>): Promise<T[]> => p.catch(() => []);

/**
 * Every instrument LabFlow can see right now, USB first, then serial, mDNS and the three simulators. Bluetooth
 * ports and system consoles are left out; serial ports with no USB adapter behind them come last, marked `other`.
 */
export async function listResources(sources: Partial<DiscoverSources> = {}, platform: NodeJS.Platform = process.platform): Promise<DiscoveredResource[]> {
  const src = { ...defaultSources, ...sources };
  const [usb, serial, mdns] = await Promise.all([
    quiet(Promise.resolve().then(() => src.usb())),
    quiet(Promise.resolve().then(() => src.serial())),
    quiet(Promise.resolve().then(() => src.mdns(MDNS_TYPES, MDNS_BROWSE_MS))),
  ]);
  const out: DiscoveredResource[] = [];
  const seen = new Set<string>();
  const add = (r: DiscoveredResource) => {
    if (seen.has(r.resource)) return;
    seen.add(r.resource);
    out.push(r);
  };

  for (const u of usb) {
    const description = [u.manufacturer, u.product].filter(Boolean).join(' ')
      || `USB instrument ${usbResource(u.vid, u.pid, u.serial).split('::').slice(1, 3).join(':')}`;
    add({ resource: usbResource(u.vid, u.pid, u.serial), via: 'usb', description });
  }

  const others: DiscoveredResource[] = [];
  for (const p of serial) {
    // macOS: the call-out side only. Windows lists COMn, Linux /dev/tty*.
    const path = platform === 'darwin' ? calloutPath(p.path) : p.path;
    if (platform === 'darwin' && !path.startsWith('/dev/cu.')) continue;
    const kind = classifySerialPort({ ...p, path });
    if (kind === 'skip') continue;
    const resource = formatResource({ kind: 'serial', path: /^COM\d+$/i.test(path) ? path.toUpperCase() : path, baud: 9600 });
    const description = p.manufacturer ? `${p.manufacturer} serial port` : 'Serial port';
    if (kind === 'other') others.push({ resource, via: 'serial', description, other: true });
    else add({ resource, via: 'serial', description });
  }

  for (const svc of mdns) {
    // Resource strings split on '::', so only IPv4 addresses (or a host name) can be written into one.
    const ip = svc.addresses.find((a) => /^\d{1,3}(\.\d{1,3}){3}$/.test(a)) ?? svc.host?.replace(/\.$/, '');
    if (!ip) continue;
    const port = svc.type === 'scpi-raw' && svc.port > 0 ? svc.port : SCPI_SOCKET_PORT;
    add({ resource: formatResource({ kind: 'socket', host: ip, port }), via: 'mdns', description: svc.name });
  }

  for (const model of ['DMM', 'PSU', 'SCOPE'] as const) {
    add({ resource: formatResource({ kind: 'sim', model }), via: 'sim', description: SIM_DESCRIPTION[model] });
  }
  for (const r of others.sort((a, b) => a.resource.localeCompare(b.resource))) add(r);
  return out;
}
