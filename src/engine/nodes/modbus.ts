// Modbus nodes. mb.open makes a session id; the others take it, talk to the device and pass it on.
import { z } from 'zod';
import { closeClient, getClient, openModbus } from '../../io/modbus/clients';
import { readBits, readRegisters, writeCoil, writeCoils, writeRegister, writeRegisters } from '../../io/modbus/client';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';

const SESSION = { k: 'session' } as const;
const F64 = { k: 'f64' } as const;
const U32 = { k: 'u32' } as const;
const sessionIn: PortDef = { id: 'session', label: 'session', type: SESSION };
const sessionOut: PortDef = { id: 'session', label: 'session', type: SESSION };
const address: PortDef = { id: 'address', label: 'address', type: U32 };
const count: PortDef = { id: 'count', label: 'count', type: U32, optional: true, default: 1 };

const types = z.enum(['u16', 'i16', 'u32', 'i32', 'f32']);
const wordOrder = z.enum(['big', 'little']);
const decodeCfg = z.object({ decode: types.default('u16'), wordOrder: wordOrder.default('big') });
const encodeCfg = z.object({ encode: types.default('u16'), wordOrder: wordOrder.default('big') });
type DecodeCfg = z.infer<typeof decodeCfg>;
type EncodeCfg = z.infer<typeof encodeCfg>;

const WIDTH_NOTE = 'Count is the number of registers read. With u32, i32 or f32 each value takes two registers, so the list has half as many values.';

const open: NodeDef<{ timeoutMs: number; parity?: 'none' | 'even' | 'odd' }> = {
  kind: 'mb.open', title: 'Modbus Open', category: 'Instruments', aliases: ['modbus', 'modbus open', 'modbus tcp', 'modbus rtu', 'plc'], glyph: 'MB',
  inputs: [{ id: 'resource', label: 'resource', type: { k: 'string' } }],
  outputs: [sessionOut],
  config: z.object({ timeoutMs: z.number().int().min(10).max(60_000).default(1000), parity: z.enum(['none', 'even', 'odd']).optional() }),
  effects: 'instrument',
  doc: 'Opens a Modbus device and gives a session for the other Modbus nodes. Use MODBUS-TCP::host::unit (port 502) or MODBUS-TCP::host::port::unit for Ethernet, and MODBUS-RTU::/dev/cu.name::baud::unit for a serial line. Serial is 8N1 unless the parity option or a trailing ::parity=even or ::parity=odd says otherwise.',
  evaluate: async (i, ctx, cfg) => ({ session: await openModbus(String(i.resource), { timeoutMs: cfg.timeoutMs, parity: cfg.parity }, ctx.signal,
    ctx.runId) }),
};

function readBitsNode(kind: string, title: string, fn: 1 | 2, aliases: string[], what: string): NodeDef {
  return {
    kind, title, category: 'Instruments', aliases, glyph: fn === 1 ? 'MB1' : 'MB2',
    inputs: [sessionIn, address, count],
    outputs: [{ id: 'values', label: 'values', type: { k: 'array', of: { k: 'bool' } } }, sessionOut],
    effects: 'instrument',
    doc: `Reads ${what} from the device, starting at the address. Count is how many to read, up to 2000. The values come back as a list of true and false.`,
    evaluate: async (i, ctx) => ({ values: await readBits(getClient(String(i.session)), fn, Number(i.address), Number(i.count ?? 1), ctx.signal), session: i.session }),
  };
}

function readRegsNode(kind: string, title: string, fn: 3 | 4, aliases: string[], what: string): NodeDef<DecodeCfg> {
  return {
    kind, title, category: 'Instruments', aliases, glyph: fn === 3 ? 'MB3' : 'MB4',
    inputs: [sessionIn, address, count],
    outputs: [{ id: 'values', label: 'values', type: { k: 'array', of: F64 } }, sessionOut],
    config: decodeCfg, effects: 'instrument',
    doc: `Reads ${what} from the device, starting at the address. Decode sets how register words become numbers: u16, i16, u32, i32 or f32, with word order big or little for the 32-bit types. ${WIDTH_NOTE}`,
    evaluate: async (i, ctx, cfg) => ({
      values: await readRegisters(getClient(String(i.session)), fn, Number(i.address), Number(i.count ?? 1), cfg.decode, cfg.wordOrder, ctx.signal),
      session: i.session,
    }),
  };
}

const writeCoilNode: NodeDef = {
  kind: 'mb.writeCoil', title: 'Modbus Write Coil', category: 'Instruments', aliases: ['write coil', 'modbus coil', 'set coil'], glyph: 'MBw',
  inputs: [sessionIn, address, { id: 'value', label: 'value', type: { k: 'bool' } }],
  outputs: [sessionOut], effects: 'instrument',
  doc: 'Switches one coil on or off on the device. This changes the real device, so wire it after the checks that should come first.',
  evaluate: async (i, ctx) => {
    await writeCoil(getClient(String(i.session)), Number(i.address), Boolean(i.value), ctx.signal);
    return { session: i.session };
  },
};

const writeCoilsNode: NodeDef = {
  kind: 'mb.writeCoils', title: 'Modbus Write Coils', category: 'Instruments', aliases: ['write coils', 'modbus coils', 'set coils'], glyph: 'MBW',
  inputs: [sessionIn, address, { id: 'values', label: 'values', type: { k: 'array', of: { k: 'bool' } } }],
  outputs: [sessionOut], effects: 'instrument',
  doc: 'Writes a list of coils in one request, starting at the address. It sends 1 to 1968 values. This changes the real device.',
  evaluate: async (i, ctx) => {
    await writeCoils(getClient(String(i.session)), Number(i.address), (i.values as unknown[]).map(Boolean), ctx.signal);
    return { session: i.session };
  },
};

const writeRegisterNode: NodeDef<EncodeCfg> = {
  kind: 'mb.writeRegister', title: 'Modbus Write Register', category: 'Instruments', aliases: ['write register', 'modbus register', 'set register'], glyph: 'MBr',
  inputs: [sessionIn, address, { id: 'value', label: 'value', type: F64 }],
  outputs: [sessionOut], config: encodeCfg, effects: 'instrument',
  doc: 'Writes one value to the device. A 16-bit value (u16 or i16) goes into one register. A 32-bit value (u32, i32 or f32) takes two registers in the chosen word order. This changes the real device.',
  evaluate: async (i, ctx, cfg) => {
    await writeRegister(getClient(String(i.session)), Number(i.address), Number(i.value), cfg.encode, cfg.wordOrder, ctx.signal);
    return { session: i.session };
  },
};

const writeRegistersNode: NodeDef<EncodeCfg> = {
  kind: 'mb.writeRegisters', title: 'Modbus Write Registers', category: 'Instruments', aliases: ['write registers', 'modbus registers', 'set registers'], glyph: 'MBR',
  inputs: [sessionIn, address, { id: 'values', label: 'values', type: { k: 'array', of: F64 } }],
  outputs: [sessionOut], config: encodeCfg, effects: 'instrument',
  doc: 'Writes a list of values in one request, starting at the address. Encode sets how each number becomes register words, and the request carries up to 123 registers. This changes the real device.',
  evaluate: async (i, ctx, cfg) => {
    await writeRegisters(getClient(String(i.session)), Number(i.address), (i.values as unknown[]).map(Number), cfg.encode, cfg.wordOrder, ctx.signal);
    return { session: i.session };
  },
};

const close: NodeDef = {
  kind: 'mb.close', title: 'Modbus Close', category: 'Instruments', aliases: ['modbus close', 'close modbus', 'disconnect'], glyph: 'MBx',
  inputs: [sessionIn], outputs: [], effects: 'instrument',
  doc: 'Closes the Modbus session and its connection or serial port. Closing a session that is already closed does nothing.',
  evaluate: async (i) => {
    await closeClient(String(i.session));
    return {};
  },
};

export function registerModbus(reg: NodeRegistry): void {
  for (const d of [
    open,
    readBitsNode('mb.readCoils', 'Modbus Read Coils', 1, ['read coils', 'modbus coils', 'fc1'], 'coils (outputs that can be switched, function 1)'),
    readBitsNode('mb.readDiscrete', 'Modbus Read Discrete Inputs', 2, ['read discrete', 'discrete inputs', 'modbus inputs', 'fc2'], 'discrete inputs (read-only bits, function 2)'),
    readRegsNode('mb.readHolding', 'Modbus Read Holding Registers', 3, ['read holding', 'holding registers', 'modbus registers', 'fc3'], 'holding registers (function 3)'),
    readRegsNode('mb.readInput', 'Modbus Read Input Registers', 4, ['read input registers', 'input registers', 'fc4'], 'input registers (read-only words, function 4)'),
    writeCoilNode, writeCoilsNode, writeRegisterNode, writeRegistersNode, close,
  ]) reg.register(d);
}
