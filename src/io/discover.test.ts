import { describe, expect, it } from 'vitest';
import { listResources, scanUsb, usbResource } from './discover';
import type { UsbDeviceLike } from './usbtmc';

const sims = [
  { resource: 'SIM::DMM', via: 'sim', description: 'Simulated digital multimeter' },
  { resource: 'SIM::PSU', via: 'sim', description: 'Simulated power supply' },
  { resource: 'SIM::SCOPE', via: 'sim', description: 'Simulated oscilloscope' },
];

function usbDevice(vid: number, pid: number, cls: number, strings: string[]): UsbDeviceLike {
  return {
    deviceDescriptor: { idVendor: vid, idProduct: pid, iManufacturer: 1, iProduct: 2, iSerialNumber: 3 },
    configDescriptor: { interfaces: [[{ bInterfaceClass: cls, bInterfaceSubClass: cls === 0xFE ? 0x03 : 0 }]] },
    open: () => {},
    close: () => {},
    getStringDescriptor: (i, cb) => cb(undefined, strings[i - 1]),
    controlTransfer: () => {},
  };
}

describe('discovery', () => {
  it('maps a USB descriptor to its resource string', () => {
    expect(usbResource(0x0957, 0x1755, 'MY12345678')).toBe('USB0::0x0957::0x1755::MY12345678::INSTR');
    expect(usbResource(0x2a8d, 0x1, 'X')).toBe('USB0::0x2A8D::0x0001::X::INSTR');
  });

  it('keeps only devices with a USBTMC interface', async () => {
    const found = await scanUsb([
      usbDevice(0x0957, 0x1755, 0xFE, ['Keysight', '34465A', 'MY12345678']),
      usbDevice(0x05ac, 0x1234, 0x03, ['Apple', 'Keyboard', 'K1']),
    ]);
    expect(found).toEqual([{ vid: 0x0957, pid: 0x1755, serial: 'MY12345678', manufacturer: 'Keysight', product: '34465A' }]);
  });

  it('lists USB, serial, mDNS and the three simulators', async () => {
    const list = await listResources({
      usb: async () => [{ vid: 0x0957, pid: 0x1755, serial: 'MY12345678', manufacturer: 'Keysight', product: '34465A' }],
      serial: async () => [
        { path: '/dev/tty.usbserial-1410', manufacturer: 'FTDI' },
        { path: '/dev/cu.usbserial-1410', manufacturer: 'FTDI' },
        { path: '/dev/cu.usbmodem2101' },
        { path: '/dev/ttyS0' },
        // Bluetooth, system consoles and an earbud port (the macOS list from the UX report).
        { path: '/dev/cu.Bluetooth-Incoming-Port' },
        { path: '/dev/tty.Bluetooth-Incoming-Port' },
        { path: '/dev/cu.debug-console' },
        { path: '/dev/cu.wlan-debug' },
        { path: '/dev/cu.Ali-AirPods-Pro' },
      ],
      mdns: async (types, ms) => {
        expect(types).toEqual(['lxi', 'scpi-raw']);
        expect(ms).toBe(2000);
        return [
          { name: 'Keysight E36312A', type: 'lxi', port: 80, addresses: ['fe80::1', '192.168.1.40'] },
          { name: 'Keysight E36312A', type: 'scpi-raw', port: 5025, addresses: ['192.168.1.40'] },
          { name: 'Rigol DS1054Z', type: 'lxi', port: 80, addresses: ['192.168.1.41'] },
        ];
      },
    }, 'darwin');
    expect(list).toEqual([
      { resource: 'USB0::0x0957::0x1755::MY12345678::INSTR', via: 'usb', description: 'Keysight 34465A' },
      { resource: 'ASRL/dev/cu.usbserial-1410::INSTR', via: 'serial', description: 'FTDI serial port' },
      { resource: 'ASRL/dev/cu.usbmodem2101::INSTR', via: 'serial', description: 'Serial port' },
      { resource: 'TCPIP0::192.168.1.40::5025::SOCKET', via: 'mdns', description: 'Keysight E36312A' },
      { resource: 'TCPIP0::192.168.1.41::5025::SOCKET', via: 'mdns', description: 'Rigol DS1054Z' },
      ...sims,
      { resource: 'ASRL/dev/cu.Ali-AirPods-Pro::INSTR', via: 'serial', description: 'Serial port', other: true },
    ]);
  });

  it('Windows: COM ports with USB or motherboard hardware are instruments, Bluetooth links are left out', async () => {
    const list = await listResources({
      usb: async () => [], mdns: async () => [],
      serial: async () => [
        { path: 'COM1', pnpId: 'ACPI\\PNP0501\\0' },
        { path: 'COM4', manufacturer: 'FTDI', vendorId: '0403', productId: '6001', pnpId: 'FTDIBUS\\VID_0403' },
        { path: 'COM7', pnpId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}' },
        { path: 'COM9' },
      ],
    }, 'win32');
    expect(list.filter((r) => r.via === 'serial')).toEqual([
      { resource: 'ASRL1::INSTR', via: 'serial', description: 'Serial port' },
      { resource: 'ASRL4::INSTR', via: 'serial', description: 'FTDI serial port' },
      { resource: 'ASRL9::INSTR', via: 'serial', description: 'Serial port', other: true },
    ]);
  });

  it('Linux: USB adapters are instruments, ttyS ports go to the other group', async () => {
    const list = await listResources({
      usb: async () => [], mdns: async () => [],
      serial: async () => [{ path: '/dev/ttyS0' }, { path: '/dev/ttyUSB0', vendorId: '067b' }, { path: '/dev/ttyACM0' }],
    }, 'linux');
    expect(list.filter((r) => r.via === 'serial')).toEqual([
      { resource: 'ASRL/dev/ttyUSB0::INSTR', via: 'serial', description: 'Serial port' },
      { resource: 'ASRL/dev/ttyACM0::INSTR', via: 'serial', description: 'Serial port' },
      { resource: 'ASRL/dev/ttyS0::INSTR', via: 'serial', description: 'Serial port', other: true },
    ]);
  });

  it('a failing source does not hide the others, and the simulators are always listed', async () => {
    const list = await listResources({
      usb: async () => { throw new Error('libusb not available'); },
      serial: async () => { throw new Error('nope'); },
      mdns: async () => [],
    });
    expect(list).toEqual(sims);
  });
});
