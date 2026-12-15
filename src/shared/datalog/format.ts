// The .lflog data log format (our own).
//
// Layout:
//   8 bytes  magic "LFLOG\0\0\0"
//   u32      version (1)
//   u32      header length in bytes
//   header   JSON (UTF-8): { created, program, groups, props }
//   blocks   repeated until the end of the file, each { u32 channelIndex, u32 count, payload }
//
// All integers are little-endian. The channel index counts channels across groups in header order.
// Payloads: f64 is count * 8 bytes, i32 is count * 4 bytes, text is count strings each as u32 byte length then UTF-8.
// A block whose channelIndex is PROPS_BLOCK carries a JSON object of properties set after the file was opened;
// its count is the payload's byte length. Later properties win over the header's.

export const LFLOG_MAGIC = Buffer.from('LFLOG\0\0\0', 'latin1');
export const LFLOG_VERSION = 1;
export const PROPS_BLOCK = 0xffffffff;
export const PREAMBLE_BYTES = 16;

export type ChannelType = 'f64' | 'i32' | 'text';
export interface ChannelInfo { name: string; unit: string; type: ChannelType; dt?: number }
export interface GroupInfo { name: string; channels: ChannelInfo[] }
export interface LogHeader { created: string; program: string; groups: GroupInfo[]; props: Record<string, string> }

export type ChannelData = Float64Array | string[];

/** What the log viewer and the log nodes need from an opened log. */
export interface LogFile {
  header: LogHeader;
  /** True when the last block was cut short (a crash while writing). Every whole block is still readable. */
  truncated: boolean;
  /** Header props merged with later ones. */
  props: Record<string, string>;
  /** How many values a channel holds. */
  length(group: string, channel: string): number;
  /** Values start..start+count (the whole channel by default). i32 channels come back as f64. */
  channel(group: string, channel: string, start?: number, count?: number): ChannelData;
}

export function channelCount(h: LogHeader): number {
  return h.groups.reduce((n, g) => n + g.channels.length, 0);
}

export function flatChannels(h: LogHeader): { index: number; group: string; channel: ChannelInfo }[] {
  const out: { index: number; group: string; channel: ChannelInfo }[] = [];
  for (const g of h.groups) for (const c of g.channels) out.push({ index: out.length, group: g.name, channel: c });
  return out;
}

export function validateHeader(h: LogHeader): void {
  const seen = new Set<string>();
  for (const g of h.groups) {
    if (!g.name) throw new Error('A log group needs a name.');
    if (seen.has(g.name)) throw new Error(`The log group "${g.name}" is listed twice.`);
    seen.add(g.name);
    const names = new Set<string>();
    for (const c of g.channels) {
      if (!c.name) throw new Error(`A channel in group "${g.name}" needs a name.`);
      if (names.has(c.name)) throw new Error(`The channel "${c.name}" is listed twice in group "${g.name}".`);
      names.add(c.name);
    }
  }
}
