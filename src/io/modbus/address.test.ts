import { describe, expect, it } from 'vitest';
import { isModbusResource, parseModbusResource } from './address';

describe('parseModbusResource', () => {
  it('TCP with default port', () => {
    expect(parseModbusResource('MODBUS-TCP::10.0.0.5::3')).toEqual({ kind: 'modbus-tcp', host: '10.0.0.5', port: 502, unit: 3 });
  });
  it('TCP with explicit port, and the port= form', () => {
    expect(parseModbusResource('MODBUS-TCP::plc.lab::1502::1')).toMatchObject({ port: 1502, unit: 1 });
    expect(parseModbusResource('modbus-tcp::plc.lab::port=1502::7')).toMatchObject({ port: 1502, unit: 7 });
  });
  it('RTU defaults to no parity', () => {
    expect(parseModbusResource('MODBUS-RTU::/dev/cu.usbserial-1::19200::5')).toEqual({ kind: 'modbus-rtu', path: '/dev/cu.usbserial-1', baud: 19200, unit: 5, parity: 'none' });
  });
  it('RTU parity from the resource or the options', () => {
    expect(parseModbusResource('MODBUS-RTU::/dev/cu.x::9600::1::parity=even')).toMatchObject({ parity: 'even' });
    expect(parseModbusResource('MODBUS-RTU::/dev/cu.x::9600::1', { parity: 'odd' })).toMatchObject({ parity: 'odd' });
  });
  it('returns null for other resources', () => {
    expect(parseModbusResource('SIM::DMM')).toBeNull();
    expect(isModbusResource('MODBUS-TCP::h::1')).toBe(true);
    expect(isModbusResource('SIM::DMM')).toBe(false);
  });
  it('explains malformed ones', () => {
    expect(() => parseModbusResource('MODBUS-TCP::host')).toThrow(/looks like/);
    expect(() => parseModbusResource('MODBUS-TCP::host::999')).toThrow(/unit 999 is outside/);
    expect(() => parseModbusResource('MODBUS-TCP::host::x::1')).toThrow(/port/);
    expect(() => parseModbusResource('MODBUS-RTU::/dev/cu.x::fast::1')).toThrow(/baud/);
    expect(() => parseModbusResource('MODBUS-RTU::/dev/cu.x::9600::1::parity=mark')).toThrow(/not recognised/);
  });
});
