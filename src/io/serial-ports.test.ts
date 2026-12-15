import { describe, expect, it } from 'vitest';
import { classifySerialPort, normalizeSerialSettings, numberedMacPorts, serialDevicePath, type SerialPortInfo } from './serial-ports';

const MAC_PORTS: SerialPortInfo[] = [
  { path: '/dev/tty.Bluetooth-Incoming-Port' }, { path: '/dev/cu.Bluetooth-Incoming-Port' },
  { path: '/dev/cu.debug-console' }, { path: '/dev/cu.wlan-debug' },
  { path: '/dev/cu.JBL-TUNE-510BT' },
  { path: '/dev/cu.usbserial-1410', vendorId: '0403', productId: '6001', manufacturer: 'FTDI' },
  { path: '/dev/tty.usbserial-1410', vendorId: '0403', productId: '6001', manufacturer: 'FTDI' },
  { path: '/dev/cu.usbmodem2101' },
];

describe('serial port classification', () => {
  it('skips Bluetooth and system consoles, keeps USB adapters, and puts unknown ports apart', () => {
    expect(classifySerialPort({ path: '/dev/cu.Bluetooth-Incoming-Port' })).toBe('skip');
    expect(classifySerialPort({ path: '/dev/cu.debug-console' })).toBe('skip');
    expect(classifySerialPort({ path: '/dev/cu.wlan-debug' })).toBe('skip');
    expect(classifySerialPort({ path: '/dev/cu.Galaxy Buds-Bluetooth' })).toBe('skip');
    expect(classifySerialPort({ path: 'COM5', pnpId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0002\\7&1' })).toBe('skip');
    expect(classifySerialPort({ path: '/dev/cu.usbserial-1410', vendorId: '0403' })).toBe('instrument');
    expect(classifySerialPort({ path: '/dev/cu.usbmodem2101' })).toBe('instrument');
    expect(classifySerialPort({ path: '/dev/ttyUSB0' })).toBe('instrument');
    expect(classifySerialPort({ path: '/dev/ttyACM1' })).toBe('instrument');
    expect(classifySerialPort({ path: 'COM1', pnpId: 'ACPI\\PNP0501\\0' })).toBe('instrument');
    expect(classifySerialPort({ path: '/dev/cu.JBL-TUNE-510BT' })).toBe('other');
    expect(classifySerialPort({ path: '/dev/ttyS0' })).toBe('other');
  });
});

describe('numbered serial ports (ASRLn::INSTR, COMn) on each system', () => {
  it('Windows opens COMn itself', async () => {
    expect(await serialDevicePath('COM3', 'win32')).toBe('COM3');
    expect(await serialDevicePath('COM12', 'win32')).toBe('COM12');
  });

  it('Linux opens /dev/ttyS(n-1), as VISA numbers them', async () => {
    expect(await serialDevicePath('COM1', 'linux')).toBe('/dev/ttyS0');
    expect(await serialDevicePath('COM4', 'linux')).toBe('/dev/ttyS3');
  });

  it('macOS opens the n-th port of the scan: USB adapters first, Bluetooth and consoles left out', async () => {
    expect(numberedMacPorts(MAC_PORTS)).toEqual(['/dev/cu.usbmodem2101', '/dev/cu.usbserial-1410', '/dev/cu.JBL-TUNE-510BT']);
    expect(await serialDevicePath('COM1', 'darwin', async () => MAC_PORTS)).toBe('/dev/cu.usbmodem2101');
    expect(await serialDevicePath('COM2', 'darwin', async () => MAC_PORTS)).toBe('/dev/cu.usbserial-1410');
    await expect(serialDevicePath('COM9', 'darwin', async () => MAC_PORTS))
      .rejects.toThrow('ASRL9::INSTR names serial port 9, and this Mac has 3. The serial ports here, in order, are 1: /dev/cu.usbmodem2101');
    await expect(serialDevicePath('COM1', 'darwin', async () => [])).rejects.toThrow(/No serial port was found/);
  });

  it('a device path opens as it is on every system', async () => {
    for (const p of ['win32', 'linux', 'darwin'] as const) expect(await serialDevicePath('/dev/cu.usbserial-1', p, async () => [])).toBe('/dev/cu.usbserial-1');
  });
});

describe('serial settings', () => {
  it('defaults to 8N1 with no flow control', () => {
    expect(normalizeSerialSettings()).toEqual({ dataBits: 8, parity: 'none', stopBits: 1, flowControl: 'none' });
  });

  it('accepts every VISA setting and common spellings', () => {
    expect(normalizeSerialSettings({ dataBits: 7, parity: 'Even', stopBits: 2, flowControl: 'RTS/CTS' }))
      .toEqual({ dataBits: 7, parity: 'even', stopBits: 2, flowControl: 'rts-cts' });
    expect(normalizeSerialSettings({ dataBits: '5', parity: 'mark', stopBits: 1.5, flowControl: 'xonxoff' }))
      .toEqual({ dataBits: 5, parity: 'mark', stopBits: 1.5, flowControl: 'xon-xoff' });
  });

  it('names a bad value and the allowed ones', () => {
    expect(() => normalizeSerialSettings({ dataBits: 9 })).toThrow('Data bits 9 is not 5, 6, 7 or 8.');
    expect(() => normalizeSerialSettings({ parity: 'pink' })).toThrow('Parity "pink" is not none, odd, even, mark or space.');
    expect(() => normalizeSerialSettings({ stopBits: 3 })).toThrow('Stop bits 3 is not 1, 1.5 or 2.');
    expect(() => normalizeSerialSettings({ flowControl: 'dtr' })).toThrow('Flow control "dtr" is not none, xon-xoff or rts-cts.');
  });
});
