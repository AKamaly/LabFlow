// Which serial ports look like instruments, and where a numbered port (ASRL3::INSTR, COM3) lives on each system.
// Discovery uses the first to keep Bluetooth audio and system consoles out of the instrument list; the serial
// transport uses the second to open COM-style names on macOS and Linux. No native module loads here.
import type { SerialFlowControl, SerialParity, SerialSettings } from './contracts';

/** What the system tells us about one serial port (the fields of serialport's list()). */
export interface SerialPortInfo { path: string; manufacturer?: string; vendorId?: string; productId?: string; pnpId?: string }

/** `instrument`: likely a bench device. `other`: an unknown port, shown apart. `skip`: never an instrument. */
export type SerialPortKind = 'instrument' | 'other' | 'skip';

/** Ports that are never instruments: Bluetooth (audio devices, the incoming port) and system debug consoles. */
const SKIP = [/bluetooth/i, /debug-console/i, /wlan-debug/i, /^\/dev\/(cu|tty)\.BLTH$/i];
/** USB serial adapters and USB CDC devices, by the names their drivers give them. */
const USB_SERIAL = /usbserial|usbmodem|SLAB_USBtoUART|wchusbserial|wchserial|usb-serial|ttyUSB\d|ttyACM\d|cu\.usb/i;

export function classifySerialPort(p: SerialPortInfo): SerialPortKind {
  const name = p.path.split('/').pop() ?? p.path;
  if (SKIP.some((re) => re.test(name) || re.test(p.path))) return 'skip';
  // Windows names Bluetooth serial links BTHENUM (or BTHMODEM) in the plug and play id.
  if (p.pnpId && /^(BTHENUM|BTHMODEM)\\/i.test(p.pnpId)) return 'skip';
  if (p.vendorId || p.productId || USB_SERIAL.test(p.path)) return 'instrument';
  // A Windows COM port with a plug and play id that is not Bluetooth is real hardware (a motherboard or PCI port).
  if (/^COM\d+$/i.test(p.path) && p.pnpId) return 'instrument';
  return 'other';
}

/** macOS lists each port twice: `/dev/tty.x` (dial-in) and `/dev/cu.x` (call-out). LabFlow uses the call-out side. */
export function calloutPath(path: string): string {
  return path.startsWith('/dev/tty.') ? '/dev/cu.' + path.slice('/dev/tty.'.length) : path;
}

/**
 * The device to open for a serial resource path. `COMn` (from ASRLn::INSTR or COMn) is the port itself on
 * Windows and /dev/ttyS(n-1) on Linux, as VISA numbers them. macOS has no port numbers, so COMn is the n-th
 * port the instrument scan lists (USB adapters first, then other ports, Bluetooth and consoles left out, each
 * group sorted by path). Any other path is opened as it is.
 */
export async function serialDevicePath(path: string, platform: NodeJS.Platform, list?: () => Promise<SerialPortInfo[]>): Promise<string> {
  const m = /^COM(\d+)$/i.exec(path);
  if (!m) return path;
  const n = Number(m[1]);
  if (platform === 'win32') return `COM${n}`;
  if (platform !== 'darwin') return `/dev/ttyS${n - 1}`;
  const ports = numberedMacPorts(list ? await list() : []);
  const hit = ports[n - 1];
  if (!hit) {
    const shown = ports.length ? ` The serial ports here, in order, are ${ports.map((p, i) => `${i + 1}: ${p}`).join(', ')}.` : ' No serial port was found.';
    throw new Error(`ASRL${n}::INSTR names serial port ${n}, and this Mac has ${ports.length}.${shown} Use the device path instead, like ASRL/dev/cu.usbserial-1410::INSTR.`);
  }
  return hit;
}

/** The macOS call-out ports in the order serialDevicePath numbers them from 1. */
export function numberedMacPorts(ports: SerialPortInfo[]): string[] {
  const seen = new Set<string>();
  const groups: Record<'instrument' | 'other', string[]> = { instrument: [], other: [] };
  for (const p of ports) {
    const path = calloutPath(p.path);
    if (!path.startsWith('/dev/cu.') || seen.has(path)) continue;
    seen.add(path);
    const kind = classifySerialPort({ ...p, path });
    if (kind !== 'skip') groups[kind].push(path);
  }
  return [...groups.instrument.sort(), ...groups.other.sort()];
}

export const SERIAL_PARITIES: readonly SerialParity[] = ['none', 'odd', 'even', 'mark', 'space'];
export const SERIAL_FLOW_CONTROLS: readonly SerialFlowControl[] = ['none', 'xon-xoff', 'rts-cts'];
const DATA_BITS = [5, 6, 7, 8] as const;
const STOP_BITS = [1, 1.5, 2] as const;

/**
 * Checks settings that came from a diagram, where they may be any number or text, and fills the defaults.
 * Throws a message that names the bad value and the allowed ones.
 */
export function normalizeSerialSettings(s: { dataBits?: unknown; parity?: unknown; stopBits?: unknown; flowControl?: unknown } = {}): Required<SerialSettings> {
  const dataBits = s.dataBits === undefined ? 8 : Number(s.dataBits);
  if (!(DATA_BITS as readonly number[]).includes(dataBits)) throw new Error(`Data bits ${String(s.dataBits)} is not 5, 6, 7 or 8.`);
  const stopBits = s.stopBits === undefined ? 1 : Number(s.stopBits);
  if (!(STOP_BITS as readonly number[]).includes(stopBits)) throw new Error(`Stop bits ${String(s.stopBits)} is not 1, 1.5 or 2.`);
  const parity = String(s.parity ?? 'none').trim().toLowerCase();
  if (!(SERIAL_PARITIES as readonly string[]).includes(parity)) throw new Error(`Parity "${String(s.parity)}" is not none, odd, even, mark or space.`);
  const flow = String(s.flowControl ?? 'none').trim().toLowerCase().replace(/[\s_/]+/g, '-').replace(/^xonxoff$/, 'xon-xoff').replace(/^rtscts$/, 'rts-cts');
  if (!(SERIAL_FLOW_CONTROLS as readonly string[]).includes(flow)) throw new Error(`Flow control "${String(s.flowControl)}" is not none, xon-xoff or rts-cts.`);
  return { dataBits: dataBits as 5 | 6 | 7 | 8, parity: parity as SerialParity, stopBits: stopBits as 1 | 1.5 | 2, flowControl: flow as SerialFlowControl };
}

