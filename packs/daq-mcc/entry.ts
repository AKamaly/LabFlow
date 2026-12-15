// MCC DAQ pack. Nodes: daq-mcc/open, aiRead, aoWrite, diRead, doWrite, scanStart, scanRead, scanStop,
// close. The driver is src/io/daq/mcc.ts; the guide is docs/DAQ.md.
import { z } from 'zod';
import { definePack } from '../../src/engine/packs/sdk';
import { daqNodes } from '../../src/io/daq/nodes';
import { MCC_INTERFACES, MCC_RANGES, openMcc, type MccRange } from '../../src/io/daq/mcc';

const ranges = Object.keys(MCC_RANGES) as [MccRange, ...MccRange[]];
const interfaces = Object.keys(MCC_INTERFACES) as [keyof typeof MCC_INTERFACES, ...(keyof typeof MCC_INTERFACES)[]];

export const mccNodes = daqNodes({
  pack: 'daq-mcc',
  vendor: 'MCC',
  openConfig: z.object({ interface: z.enum(interfaces).default('ANY'), library: z.string().default('') }),
  aiConfig: z.object({ range: z.enum(ranges).default('BIP10VOLTS'), mode: z.enum(['SINGLE_ENDED', 'DIFFERENTIAL']).default('SINGLE_ENDED') }),
  aoConfig: z.object({ range: z.enum(ranges).default('UNI5VOLTS') }),
  open: (device, c, ctx) => openMcc({ identifier: device, interface: c.interface, library: c.library,
    sleep: (ms, s) => ctx.clock.sleep(ms, s) }, ctx.signal),
  aiOptions: (c) => ({ range: c.range, mode: c.mode }),
  aoOptions: (c) => ({ range: c.range }),
  examples: { ai: '0', ao: '0', di: 'FIRSTPORTA', do: 'FIRSTPORTB', device: 'unique id (serial) or product name' },
  vendorDoc: 'It uses MCC\'s uldaq library; analog channels are numbers (0, 1, ...), digital lines are whole ports (AUXPORT, FIRSTPORTA, FIRSTPORTB), and range and mode pick the uldaq Range and input mode. Check your device\'s manual for the ranges it supports.',
});

export default definePack({ nodes: mccNodes });
