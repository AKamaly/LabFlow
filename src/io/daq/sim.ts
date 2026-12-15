// The SIM DAQ device: open "SIM" in either DAQ pack. Needs no hardware and no vendor library. Deterministic:
// - an analog input reads back what was written to the output with the same number (AIN0 after DAC0, or 0 after 0),
//   else (n + 1) / 10 volts for channel n;
// - a digital input reads back the digital output with the same name, else 0;
// - a scan gives, for channel n, a 10 Hz sine of amplitude n + 1, sample k at time k / rate.
// Reports label its values Simulated.
import { DAQ_ERR, DaqError, type DaqDevice, type DaqDeviceInfo, type ScanBlock, type ScanStarted, type Sleep } from './types';

export const SIM_SCAN_HZ = 10;

/** The number at the end of a channel name: AIN3, DAC3, AI3 and 3 all give 3. */
export function channelNumber(name: string): number {
  const m = /(\d+)$/.exec(name.trim());
  if (!m) throw new DaqError(DAQ_ERR.input, `"${name}" is not a channel name. Use a name ending in its number, such as AIN0.`);
  return Number(m[1]);
}

export class SimDaq implements DaqDevice {
  readonly info: DaqDeviceInfo;
  private ao = new Map<number, number>();
  private dout = new Map<string, number>();
  private scan: { nums: number[]; rate: number; perRead: number; k: number } | undefined;
  private closed = false;

  constructor(vendor: DaqDeviceInfo['vendor'], private readonly sleep?: Sleep) {
    this.info = { vendor, model: `${vendor} SIM`, serial: 'SIM', simulated: true, resource: `SIM::${vendor}` };
  }

  private live(): void {
    if (this.closed) throw new DaqError(DAQ_ERR.session, 'This SIM device is closed.');
  }

  async aiRead(channels: string[]): Promise<number[]> {
    this.live();
    return channels.map((c) => {
      const n = channelNumber(c);
      return this.ao.get(n) ?? (n + 1) / 10;
    });
  }

  async aoWrite(channels: string[], values: number[]): Promise<void> {
    this.live();
    channels.forEach((c, i) => this.ao.set(channelNumber(c), values[i]));
  }

  async diRead(lines: string[]): Promise<number[]> {
    this.live();
    return lines.map((l) => this.dout.get(l.trim().toUpperCase()) ?? 0);
  }

  async doWrite(lines: string[], values: number[]): Promise<void> {
    this.live();
    lines.forEach((l, i) => this.dout.set(l.trim().toUpperCase(), values[i]));
  }

  async scanStart(channels: string[], rate: number, scansPerRead: number): Promise<ScanStarted> {
    this.live();
    if (this.scan) throw new DaqError(DAQ_ERR.scan, 'A scan is already running on this device. Stop it first.');
    this.scan = { nums: channels.map(channelNumber), rate, perRead: scansPerRead, k: 0 };
    return { rate, channels, scansPerRead };
  }

  async scanRead(signal: AbortSignal): Promise<ScanBlock> {
    this.live();
    const s = this.scan;
    if (!s) throw new DaqError(DAQ_ERR.scan, 'No scan is running. Start one with Scan Start.');
    if (this.sleep) await this.sleep((s.perRead / s.rate) * 1000, signal);
    const data = s.nums.map((n) => Array.from({ length: s.perRead },
      (_, j) => (n + 1) * Math.sin((2 * Math.PI * SIM_SCAN_HZ * (s.k + j)) / s.rate)));
    s.k += s.perRead;
    return { data, backlog: 0 };
  }

  async scanStop(): Promise<void> {
    this.scan = undefined;
  }

  async close(): Promise<void> {
    this.scan = undefined;
    this.closed = true;
  }
}
