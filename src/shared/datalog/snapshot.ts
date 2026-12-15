// A plain copy of an opened data log, so it can cross IPC (the reader needs Node's Buffer; the renderer has none).
// Type-only imports: format.ts builds a Buffer at load time.
import type { ChannelData, LogFile, LogHeader } from './format';

export interface LogSnapshot {
  header: LogHeader;
  truncated: boolean;
  props: Record<string, string>;
  /** Every channel's values, keyed `<group>\0<channel>`. */
  data: Record<string, ChannelData>;
}

const key = (group: string, channel: string) => `${group}\0${channel}`;

export function snapshotLog(file: LogFile): LogSnapshot {
  const data: Record<string, ChannelData> = {};
  for (const g of file.header.groups) for (const c of g.channels) data[key(g.name, c.name)] = file.channel(g.name, c.name);
  return { header: file.header, truncated: file.truncated, props: file.props, data };
}

export function logFromSnapshot(s: LogSnapshot): LogFile {
  const get = (group: string, channel: string): ChannelData => {
    const d = s.data[key(group, channel)];
    if (!d) throw new Error(`The data log has no channel "${channel}" in group "${group}".`);
    return d;
  };
  return {
    header: s.header, truncated: s.truncated, props: s.props,
    length: (g, c) => get(g, c).length,
    channel: (g, c, start = 0, count) => {
      const d = get(g, c);
      const end = count === undefined ? d.length : Math.min(d.length, start + count);
      return d instanceof Float64Array ? d.subarray(start, end) : d.slice(start, end);
    },
  };
}
