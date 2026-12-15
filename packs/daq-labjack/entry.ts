// LabJack DAQ pack. Nodes: daq-labjack/open, aiRead, aoWrite, diRead, doWrite, scanStart, scanRead,
// scanStop, close. The driver is src/io/daq/labjack.ts; the guide is docs/DAQ.md.
import { z } from 'zod';
import { definePack } from '../../src/engine/packs/sdk';
import { daqNodes } from '../../src/io/daq/nodes';
import { LJM_CONNECTIONS, LJM_DEVICE_TYPES, openLabJack } from '../../src/io/daq/labjack';

const deviceTypes = Object.keys(LJM_DEVICE_TYPES) as [keyof typeof LJM_DEVICE_TYPES, ...(keyof typeof LJM_DEVICE_TYPES)[]];
const connections = Object.keys(LJM_CONNECTIONS) as [keyof typeof LJM_CONNECTIONS, ...(keyof typeof LJM_CONNECTIONS)[]];

export const labjackNodes = daqNodes({
  pack: 'daq-labjack',
  vendor: 'LabJack',
  openConfig: z.object({
    deviceType: z.enum(deviceTypes).default('ANY'),
    connection: z.enum(connections).default('ANY'),
    library: z.string().default(''),
  }),
  aiConfig: z.object({ range: z.number().min(0).default(0) }),
  aoConfig: z.object({}),
  open: (device, c, ctx) => openLabJack({ identifier: device, deviceType: c.deviceType, connection: c.connection, library: c.library }, ctx.signal),
  aiOptions: (c) => ({ range: c.range }),
  aoOptions: () => ({}),
  examples: { ai: 'AIN0', ao: 'DAC0', di: 'FIO0', do: 'FIO1', device: 'serial number, IP address or device name' },
  vendorDoc: 'It uses the LJM library from LabJack\'s installer; channels are LJM register names such as AIN0, DAC0 and FIO0, and range (volts, 0 keeps the device setting) sets AIN#_RANGE.',
});

export default definePack({ nodes: labjackNodes });
