import { describe, expect, it } from 'vitest';
import { formatResource, isModbusResource, parseModbusResource, parseResource } from './resource';

const table: [string, ReturnType<typeof parseResource>][] = [
  ['TCPIP0::192.168.1.50::5025::SOCKET', { kind: 'socket', host: '192.168.1.50', port: 5025 }],
  ['tcpip::dmm.local::5025::socket', { kind: 'socket', host: 'dmm.local', port: 5025 }],
  ['TCPIP1::10.0.0.2::5024::SOCKET', { kind: 'socket', host: '10.0.0.2', port: 5024 }],
  ['USB0::0x0957::0x1755::MY12345678::INSTR', { kind: 'usbtmc', vid: 0x0957, pid: 0x1755, serial: 'MY12345678' }],
  ['usb::0x2a8d::0x0101::SN-1', { kind: 'usbtmc', vid: 0x2a8d, pid: 0x0101, serial: 'SN-1' }],
  ['USB0::2391::5973::MY1::0::INSTR', { kind: 'usbtmc', vid: 2391, pid: 5973, serial: 'MY1' }],
  ['ASRL/dev/cu.usbserial-1410::INSTR', { kind: 'serial', path: '/dev/cu.usbserial-1410', baud: 9600 }],
  ['SIM::DMM', { kind: 'sim', model: 'DMM' }],
  ['sim::psu', { kind: 'sim', model: 'PSU' }],
  ['SIM::SCOPE::INSTR', { kind: 'sim', model: 'SCOPE' }],
  ['TCPIP0::192.168.1.50::INSTR', { kind: 'vxi11', board: 0, host: '192.168.1.50', device: 'inst0' }],
  ['TCPIP0::192.168.1.50::inst0::INSTR', { kind: 'vxi11', board: 0, host: '192.168.1.50', device: 'inst0' }],
  ['TCPIP0::192.168.1.50', { kind: 'vxi11', board: 0, host: '192.168.1.50', device: 'inst0' }],
  ['TCPIP1::10.0.0.5::gpib0,7::INSTR', { kind: 'vxi11', board: 1, host: '10.0.0.5', device: 'gpib0,7' }],
  ['TCPIP0::10.0.0.5::hislip0::INSTR', { kind: 'hislip', board: 0, host: '10.0.0.5', subAddress: 'hislip0', port: 4880 }],
  ['tcpip::k-34465a::HiSLIP1,4881::instr', { kind: 'hislip', board: 0, host: 'k-34465a', subAddress: 'hislip1', port: 4881 }],
  ['MODBUS-TCP::10.0.0.9::1', { kind: 'modbus-tcp', host: '10.0.0.9', port: 502, unit: 1 }],
  ['modbus-tcp::plc.local::1502::3', { kind: 'modbus-tcp', host: 'plc.local', port: 1502, unit: 3 }],
  ['MODBUS-RTU::/dev/cu.usbserial-1::19200::7::parity=even',
    { kind: 'modbus-rtu', path: '/dev/cu.usbserial-1', baud: 19200, unit: 7, parity: 'even' }],
  // Windows COM ports and VISA port numbers: one canonical COMn path, mapped per system when the port opens.
  ['ASRL3::INSTR', { kind: 'serial', path: 'COM3', baud: 9600 }],
  ['asrl12', { kind: 'serial', path: 'COM12', baud: 9600 }],
  ['ASRLCOM3::INSTR', { kind: 'serial', path: 'COM3', baud: 9600 }],
  ['COM3', { kind: 'serial', path: 'COM3', baud: 9600 }],
  ['com7::INSTR', { kind: 'serial', path: 'COM7', baud: 9600 }],
  ['ASRL/dev/ttyUSB0::INSTR', { kind: 'serial', path: '/dev/ttyUSB0', baud: 9600 }],
  // Resources only a VISA library opens.
  ['GPIB0::5::INSTR', { kind: 'visa', resource: 'GPIB0::5::INSTR' }],
  ['gpib::12', { kind: 'visa', resource: 'GPIB0::12::INSTR' }],
  ['GPIB1::5::3::INSTR', { kind: 'visa', resource: 'GPIB1::5::3::INSTR' }],
  ['GPIB0::INTFC', { kind: 'visa', resource: 'GPIB0::INTFC' }],
  ['PXI0::3-0::INSTR', { kind: 'visa', resource: 'PXI0::3-0::INSTR' }],
  ['pxi0::CHASSIS1::SLOT3::INSTR', { kind: 'visa', resource: 'PXI0::CHASSIS1::SLOT3::INSTR' }],
  ['VXI0::1::INSTR', { kind: 'visa', resource: 'VXI0::1::INSTR' }],
  ['USB0::0x1234::0x5678::SN1::RAW', { kind: 'visa', resource: 'USB0::0x1234::0x5678::SN1::RAW' }],
];

describe('parseResource', () => {
  it.each(table)('parseResource(%s)', (s, expected) => {
    expect(parseResource(s)).toEqual(expected);
  });

  it('VXI-11 and HiSLIP errors come from the TCPIP INSTR parser', () => {
    expect(parseResource('TCPIP0::10.0.0.5::hislip0,99999::INSTR')).toEqual({ error: 'Bad HiSLIP port in TCPIP0::10.0.0.5::hislip0,99999::INSTR' });
    expect(parseResource('TCPIP0::10.0.0.5::bad name::INSTR')).toEqual({ error: "Bad device name 'bad name' in TCPIP0::10.0.0.5::bad name::INSTR" });
  });

  it('a malformed Modbus resource is an error, not a throw', () => {
    expect(parseResource('MODBUS-TCP::host::502::999')).toEqual({ error: 'Modbus unit 999 is outside 0 to 255.' });
    const r = parseResource('MODBUS-RTU::/dev/cu.x::fast::1');
    expect('error' in r && /baud rate/.test(r.error)).toBe(true);
  });

  it('re-exports the Modbus parser', () => {
    expect(isModbusResource('MODBUS-TCP::h::1')).toBe(true);
    expect(isModbusResource('SIM::DMM')).toBe(false);
    expect(parseModbusResource('SIM::DMM')).toBeNull();
  });

  it.each(['', 'hello', 'GPIB0::31::INSTR', 'GPIB0::INSTR', 'GPIB0::5::40::INSTR', 'TCPIP0::host::99999::SOCKET', 'TCPIP0::::5025::SOCKET',
    'USB0::0xZZZZ::0x1755::SN::INSTR', 'USB0::0x0957::0x1755', 'ASRL0::INSTR', 'COM0', 'ASRLcomX::INSTR', 'ASRL3::SOCKET', 'PXI0', 'SIM::FOO'])(
    'garbage %j is an error', (s) => {
      const r = parseResource(s);
      expect('error' in r && r.error.length > 0).toBe(true);
    });

  it('a GPIB address error names the allowed range', () => {
    const r = parseResource('GPIB0::31::INSTR');
    expect('error' in r && r.error).toMatch(/GPIB address from 0 to 30/);
  });

  it('formatResource writes a COM port as ASRLn::INSTR', () => {
    expect(formatResource({ kind: 'serial', path: 'COM3', baud: 9600 })).toBe('ASRL3::INSTR');
  });

  it('formatResource round-trips', () => {
    for (const s of ['TCPIP0::192.168.1.50::5025::SOCKET', 'USB0::0x0957::0x1755::MY12345678::INSTR',
      'ASRL/dev/cu.usbserial-1410::INSTR', 'SIM::DMM', 'TCPIP0::10.0.0.5::inst0::INSTR', 'TCPIP2::[fe80::1]::hislip0::INSTR',
      'TCPIP0::h::hislip0,5000::INSTR', 'MODBUS-TCP::10.0.0.9::502::1', 'MODBUS-RTU::/dev/cu.x::9600::1',
      'MODBUS-RTU::/dev/cu.x::9600::1::parity=odd', 'ASRL3::INSTR', 'GPIB0::5::INSTR', 'PXI0::3-0::INSTR']) {
      const r = parseResource(s);
      if ('error' in r) throw new Error(r.error);
      expect(formatResource(r)).toBe(s);
    }
  });
});
