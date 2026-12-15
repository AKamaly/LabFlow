// instrument I/O contract types, copied from the plan's Interfaces block.
// Types only. resource.ts, transport.ts and session-pool.ts re-export these.

export type ResourceAddress =
  | { kind: 'socket'; host: string; port: number }                      // TCPIP[n]::host::port::SOCKET
  | { kind: 'usbtmc'; vid: number; pid: number; serial: string }        // USB[n]::0xVID::0xPID::SERIAL[::INSTR]
  | { kind: 'serial'; path: string; baud: number }                       // ASRL/dev/cu.x::INSTR, ASRL3::INSTR, COM3 (path COM3)  (baud via opts, default 9600)
  | { kind: 'sim'; model: 'DMM' | 'PSU' | 'SCOPE' }                      // SIM::DMM
  | { kind: 'vxi11'; board: number; host: string; device: string }       // TCPIP[n]::host[::inst0]::INSTR
  | { kind: 'hislip'; board: number; host: string; subAddress: string; port: number }   // TCPIP[n]::host::hislip0[,port]::INSTR
  | { kind: 'modbus-tcp'; host: string; port: number; unit: number }    // MODBUS-TCP::host[::port]::unit (opened by mb.open)
  | { kind: 'modbus-rtu'; path: string; baud: number; unit: number; parity: 'none' | 'even' | 'odd' }   // MODBUS-RTU::path::baud::unit
  | { kind: 'visa'; resource: string };                                  // GPIB0::5::INSTR, PXI..., VXI..., USB...::RAW: opened by an installed VISA library
export interface Transport { write(data: string): Promise<void>; read(opts: { timeoutMs: number; termination: string }): Promise<string>;
  clear(): Promise<void>; close(): Promise<void>;
  /** Reads exactly `count` bytes (latin1 text, one char per byte), ignoring the termination. Stream transports have it. */
  readBytes?(count: number, opts: { timeoutMs: number }): Promise<string> }

export type SerialParity = 'none' | 'odd' | 'even' | 'mark' | 'space';
export type SerialFlowControl = 'none' | 'xon-xoff' | 'rts-cts';
/** Serial line settings (VISA ASRL attributes). Anything left out is 8 data bits, no parity, 1 stop bit, no flow control. */
export interface SerialSettings { dataBits?: 5 | 6 | 7 | 8; parity?: SerialParity; stopBits?: 1 | 1.5 | 2; flowControl?: SerialFlowControl }
/** How a session reaches the instrument: LabFlow's own transports (with a VISA library for GPIB, PXI and VXI), or a VISA library for everything. */
export type SessionBackend = 'auto' | 'visa';
export interface SessionOpts { timeoutMs: number /*5000*/; termination: string /*'\n'*/; baud?: number;
  serial?: SerialSettings; backend?: SessionBackend }
