// USB DAQ devices the Instruments window should mention. Only the USB vendor id is read (no device is opened), so
// the scan is quick and safe for devices that have no macOS driver at all.
// - NI (0x3923): NI ships no DAQmx driver for macOS, so LabFlow cannot drive these devices. The window says so.
// - LabJack (0x0CD5) and MCC (0x09DB): driven by the DAQ packs, not as SCPI instruments. The window points there.
import { realUsbDevices, type UsbDeviceLike } from '../usbtmc';

export const NI_USB_VID = 0x3923;
export const LABJACK_USB_VID = 0x0cd5;
export const MCC_USB_VID = 0x09db;

export interface UsbDaqDevice {
  vendor: 'NI' | 'LabJack' | 'MCC';
  vid: number;
  pid: number;
  /** True when a LabFlow pack can drive it. */
  supported: boolean;
  /** One short paragraph for the Instruments window. */
  note: string;
}

export const NI_DAQ_NOTE = 'LabFlow cannot drive NI DAQ devices on a Mac. NI ships no DAQmx driver for macOS. '
  + 'LabJack and MCC devices work through their DAQ packs.';
export const LABJACK_NOTE = 'Use the LabJack DAQ pack: put LabJack Open on the diagram. This needs LJM from LabJack\'s installer.';
export const MCC_NOTE = 'Use the MCC DAQ pack: put MCC Open on the diagram. This needs MCC\'s uldaq library.';

const hex = (n: number) => `0x${n.toString(16).toUpperCase().padStart(4, '0')}`;

/** Sorts USB vendor and product ids into the DAQ devices worth a note. Everything else is ignored. */
export function classifyUsbDaq(ids: { vid: number; pid: number }[]): UsbDaqDevice[] {
  const out: UsbDaqDevice[] = [];
  for (const { vid, pid } of ids) {
    if (vid === NI_USB_VID) out.push({ vendor: 'NI', vid, pid, supported: false, note: NI_DAQ_NOTE });
    else if (vid === LABJACK_USB_VID) out.push({ vendor: 'LabJack', vid, pid, supported: true, note: LABJACK_NOTE });
    else if (vid === MCC_USB_VID) out.push({ vendor: 'MCC', vid, pid, supported: true, note: MCC_NOTE });
  }
  return out;
}

/** "NI USB device (vendor 0x3923, product 0x7272)". */
export function usbDaqLabel(d: UsbDaqDevice): string {
  return `${d.vendor} USB device (vendor ${hex(d.vid)}, product ${hex(d.pid)})`;
}

/** Scans the USB bus. Any failure (no libusb, no permission) gives an empty list. */
export async function scanUsbDaq(devices?: UsbDeviceLike[]): Promise<UsbDaqDevice[]> {
  try {
    const list = devices ?? (await realUsbDevices());
    return classifyUsbDaq(list.map((d) => ({ vid: d.deviceDescriptor.idVendor, pid: d.deviceDescriptor.idProduct })));
  } catch {
    return [];
  }
}
