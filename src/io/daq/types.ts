// The vendor-neutral DAQ device that the LabJack and MCC packs drive. Each pack has a driver that opens
// one of these over its vendor library, plus a simulated device (open "SIM") that needs no hardware or library.
import { NodeError } from '../../engine/nodes/errflow';

/**
 * DAQ error codes (5801 to 5806):
 * 5801 the vendor library is not installed, 5802 the device could not be opened, 5803 the vendor library reported
 * an error, 5804 the session is missing, closed or lost, 5805 a scan is not in the right state, 5806 a bad channel
 * name or value.
 */
export const DAQ_ERR = { notInstalled: 5801, open: 5802, vendor: 5803, session: 5804, scan: 5805, input: 5806 } as const;

/** A DAQ failure with its error code. Nodes put it on errOut as it is. */
export class DaqError extends NodeError {
  constructor(code: number, message: string) {
    super(code, message);
    this.name = 'DaqError';
  }
}

export interface DaqDeviceInfo {
  vendor: 'LabJack' | 'MCC';
  model: string;
  serial: string;
  /** True for the SIM device. Its values are labelled Simulated in reports. */
  simulated: boolean;
  /** What a report lists as the source, for example "LabJack T7 470012345" or "SIM::LabJack". */
  resource: string;
}

/** Per-call options from a node's config. Each driver reads the fields it understands. */
export interface DaqAiOptions {
  /** LabJack: input range in volts (0 leaves the device setting). MCC: a Range name such as BIP10VOLTS. */
  range?: number | string;
  /** MCC: SINGLE_ENDED or DIFFERENTIAL. */
  mode?: string;
}

export interface DaqAoOptions {
  /** MCC: the output Range name, such as UNI5VOLTS. LabJack ignores it. */
  range?: string;
}

export interface ScanStarted {
  /** The scan rate the device will actually use, in scans per second. */
  rate: number;
  channels: string[];
  /** Scans each scanRead returns. */
  scansPerRead: number;
}

export interface ScanBlock {
  /** One list of samples per channel, in channel order. */
  data: number[][];
  /** Scans waiting in the device and library buffers after this read. A growing backlog means reads are too slow. */
  backlog: number;
}

export interface DaqDevice {
  readonly info: DaqDeviceInfo;
  aiRead(channels: string[], opts: DaqAiOptions, signal: AbortSignal): Promise<number[]>;
  aoWrite(channels: string[], values: number[], opts: DaqAoOptions, signal: AbortSignal): Promise<void>;
  /** LabJack: 0 or 1 per line. MCC: the value of each digital port. */
  diRead(lines: string[], signal: AbortSignal): Promise<number[]>;
  doWrite(lines: string[], values: number[], signal: AbortSignal): Promise<void>;
  scanStart(channels: string[], rate: number, scansPerRead: number, opts: DaqAiOptions, signal: AbortSignal): Promise<ScanStarted>;
  /** Waits for the next block of scansPerRead scans. */
  scanRead(signal: AbortSignal): Promise<ScanBlock>;
  scanStop(): Promise<void>;
  /** Stops any scan and releases the device. Never throws for a device that is already gone. */
  close(): Promise<void>;
}

/** Waits `ms` or rejects on abort. Drivers that poll take one (the node passes the run's clock). */
export type Sleep = (ms: number, signal: AbortSignal) => Promise<void>;
