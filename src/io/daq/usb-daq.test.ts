import { describe, expect, it } from 'vitest';
import { classifyUsbDaq, NI_DAQ_NOTE, scanUsbDaq, usbDaqLabel } from './usb-daq';

describe('USB DAQ notes for the Instruments window', () => {
  it('flags an NI USB DAQ (vendor 0x3923) as unsupported and points LabJack and MCC at their packs', () => {
    const r = classifyUsbDaq([{ vid: 0x3923, pid: 0x7272 }, { vid: 0x0957, pid: 0x1755 }, { vid: 0x0cd5, pid: 7 }, { vid: 0x09db, pid: 0xe8 }]);
    expect(r.map((d) => [d.vendor, d.supported])).toEqual([['NI', false], ['LabJack', true], ['MCC', true]]);
    expect(r[0].note).toBe(NI_DAQ_NOTE);
    expect(NI_DAQ_NOTE).toBe('LabFlow cannot drive NI DAQ devices on a Mac. NI ships no DAQmx driver for macOS. LabJack and MCC devices work through their DAQ packs.');
    expect(usbDaqLabel(r[0])).toBe('NI USB device (vendor 0x3923, product 0x7272)');
  });

  it('reads only the device descriptor, never opens a device', async () => {
    const dev = { deviceDescriptor: { idVendor: 0x3923, idProduct: 0x7272, iSerialNumber: 0, iManufacturer: 0, iProduct: 0 },
      open: () => { throw new Error('must not open'); }, close: () => {}, getStringDescriptor: () => {}, controlTransfer: () => undefined };
    expect((await scanUsbDaq([dev])).map((d) => d.vendor)).toEqual(['NI']);
  });
});
