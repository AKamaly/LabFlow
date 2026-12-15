// Exports one data log channel as CSV text.
import type { LogFile } from './format';

const quote = (s: string): string => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function channelToCsv(file: Pick<LogFile, 'header' | 'channel'>, group: string, channel: string): string {
  const info = file.header.groups.find((g) => g.name === group)?.channels.find((c) => c.name === channel);
  if (!info) throw new Error(`The log has no channel "${channel}" in group "${group}".`);
  const data = file.channel(group, channel);
  const head = ['index'];
  if (info.dt) head.push('time_s');
  head.push(info.unit ? `${channel} (${info.unit})` : channel);
  const lines = [head.map(quote).join(',')];
  for (let i = 0; i < data.length; i++) {
    const row = [String(i)];
    if (info.dt) row.push(String(i * info.dt));
    row.push(quote(String(data[i])));
    lines.push(row.join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

/** A file name for an exported channel, safe on Mac and Windows. */
export function csvFileName(group: string, channel: string): string {
  return `${group}-${channel}.csv`.replace(/[\\/:*?"<>|\s]+/g, '_');
}
