// Reads a .lflog file. A cut-off last block (a crash while writing) is dropped and reported as truncated.
import fs from 'node:fs';
import {
  LFLOG_MAGIC, LFLOG_VERSION, PREAMBLE_BYTES, PROPS_BLOCK, flatChannels,
  type ChannelData, type LogFile, type LogHeader,
} from './format';

interface Span { offset: number; count: number }

export function parseLog(buf: Buffer): LogFile {
  if (buf.length < PREAMBLE_BYTES || !buf.subarray(0, 8).equals(LFLOG_MAGIC)) throw new Error('This is not a LabFlow data log (the file does not start with the LFLOG marker).');
  const version = buf.readUInt32LE(8);
  if (version !== LFLOG_VERSION) throw new Error(`This data log is version ${version}. This LabFlow reads version ${LFLOG_VERSION}.`);
  const headerLen = buf.readUInt32LE(12);
  if (PREAMBLE_BYTES + headerLen > buf.length) throw new Error('The data log header is cut short, so the file cannot be read.');
  let header: LogHeader;
  try {
    header = JSON.parse(buf.subarray(PREAMBLE_BYTES, PREAMBLE_BYTES + headerLen).toString('utf8')) as LogHeader;
  } catch {
    throw new Error('The data log header is not valid JSON, so the file cannot be read.');
  }
  const channels = flatChannels(header);
  const spans: Span[][] = channels.map(() => []);
  const props: Record<string, string> = { ...header.props };
  let truncated = false;
  let pos = PREAMBLE_BYTES + headerLen;
  while (pos < buf.length) {
    if (pos + 8 > buf.length) { truncated = true; break; }
    const index = buf.readUInt32LE(pos);
    const count = buf.readUInt32LE(pos + 4);
    const start = pos + 8;
    let end: number;
    if (index === PROPS_BLOCK) {
      end = start + count;
    } else if (index >= channels.length) {
      throw new Error(`The data log has a block for channel ${index}, but the header lists only ${channels.length}.`);
    } else if (channels[index].channel.type === 'f64') {
      end = start + count * 8;
    } else if (channels[index].channel.type === 'i32') {
      end = start + count * 4;
    } else {
      end = start;
      let ok = true;
      for (let i = 0; i < count; i++) {
        if (end + 4 > buf.length) { ok = false; break; }
        end += 4 + buf.readUInt32LE(end);
        if (end > buf.length) { ok = false; break; }
      }
      if (!ok) end = buf.length + 1;
    }
    if (end > buf.length) { truncated = true; break; }
    if (index === PROPS_BLOCK) {
      try { Object.assign(props, JSON.parse(buf.subarray(start, end).toString('utf8'))); } catch { truncated = true; break; }
    } else {
      spans[index].push({ offset: start, count });
    }
    pos = end;
  }

  const find = (group: string, channel: string) => {
    const hit = channels.find((c) => c.group === group && c.channel.name === channel);
    if (!hit) throw new Error(`The log has no channel "${channel}" in group "${group}".`);
    return hit;
  };
  const total = (i: number) => spans[i].reduce((n, s) => n + s.count, 0);

  return {
    header, truncated, props,
    length: (group, channel) => total(find(group, channel).index),
    channel(group, channel, start = 0, count) {
      const hit = find(group, channel);
      const all = total(hit.index);
      const from = Math.max(0, Math.min(Math.floor(start), all));
      const to = count === undefined ? all : Math.min(all, from + Math.max(0, Math.floor(count)));
      const type = hit.channel.type;
      if (type === 'text') {
        const out: string[] = [];
        let seen = 0;
        for (const s of spans[hit.index]) {
          let p = s.offset;
          for (let i = 0; i < s.count; i++) {
            const len = buf.readUInt32LE(p);
            if (seen >= from && seen < to) out.push(buf.toString('utf8', p + 4, p + 4 + len));
            p += 4 + len;
            seen++;
          }
          if (seen >= to) break;
        }
        return out;
      }
      const out = new Float64Array(to - from);
      const width = type === 'f64' ? 8 : 4;
      let seen = 0;
      let o = 0;
      for (const s of spans[hit.index]) {
        const sEnd = seen + s.count;
        if (sEnd > from && seen < to) {
          const a = Math.max(from, seen);
          const b = Math.min(to, sEnd);
          const base = s.offset + (a - seen) * width;
          if (type === 'f64') {
            // Copy bytes: the block may not be 8-aligned inside the file buffer.
            new Uint8Array(out.buffer, o * 8, (b - a) * 8).set(buf.subarray(base, base + (b - a) * 8));
          } else {
            for (let i = 0; i < b - a; i++) out[o + i] = buf.readInt32LE(base + i * 4);
          }
          o += b - a;
        }
        seen = sEnd;
        if (seen >= to) break;
      }
      return out as ChannelData;
    },
  };
}

export async function readLog(path: string): Promise<LogFile> {
  return parseLog(await fs.promises.readFile(path));
}
