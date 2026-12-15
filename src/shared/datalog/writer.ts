// Appends blocks to a .lflog file. Every append is one write call, so a crash loses at most the last block.
import fs from 'node:fs';
import {
  LFLOG_MAGIC, LFLOG_VERSION, PROPS_BLOCK, flatChannels, validateHeader,
  type LogHeader,
} from './format';

export interface LogWriter {
  readonly path: string;
  readonly header: LogHeader;
  /** Appends values to a channel. Strings for text channels, numbers otherwise. */
  append(group: string, channel: string, values: ArrayLike<number> | string[]): void;
  /** Sets a property. It is stored as a block, so it survives a crash after this call. */
  setProp(key: string, value: string): void;
  close(): void;
}

export function createLogWriter(path: string, init: { program?: string; groups: LogHeader['groups']; props?: Record<string, string>; created?: string }): LogWriter {
  const header: LogHeader = {
    created: init.created ?? new Date().toISOString(),
    program: init.program ?? '',
    groups: init.groups,
    props: { ...(init.props ?? {}) },
  };
  validateHeader(header);
  const json = Buffer.from(JSON.stringify(header), 'utf8');
  const pre = Buffer.alloc(16);
  LFLOG_MAGIC.copy(pre, 0);
  pre.writeUInt32LE(LFLOG_VERSION, 8);
  pre.writeUInt32LE(json.length, 12);
  const fd = fs.openSync(path, 'w');
  fs.writeSync(fd, Buffer.concat([pre, json]));
  const channels = flatChannels(header);
  let closed = false;

  const block = (index: number, count: number, payload: Buffer): void => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(index, 0);
    head.writeUInt32LE(count, 4);
    // One syscall per block (head and payload together) keeps a crash from splitting them.
    fs.writeSync(fd, payload.length < 1 << 20 ? Buffer.concat([head, payload]) : head);
    if (payload.length >= 1 << 20) fs.writeSync(fd, payload);
  };

  return {
    path, header,
    append(group, channel, values) {
      if (closed) throw new Error('The log is already closed.');
      const hit = channels.find((c) => c.group === group && c.channel.name === channel);
      if (!hit) throw new Error(`The log has no channel "${channel}" in group "${group}".`);
      const n = values.length;
      if (n === 0) return;
      const type = hit.channel.type;
      if (type === 'text') {
        const parts: Buffer[] = [];
        for (const s of values as string[]) {
          const b = Buffer.from(String(s), 'utf8');
          const len = Buffer.alloc(4);
          len.writeUInt32LE(b.length, 0);
          parts.push(len, b);
        }
        block(hit.index, n, Buffer.concat(parts));
      } else if (type === 'i32') {
        const buf = Buffer.alloc(n * 4);
        for (let i = 0; i < n; i++) buf.writeInt32LE(Math.trunc(Number((values as ArrayLike<number>)[i])), i * 4);
        block(hit.index, n, buf);
      } else {
        const f = new Float64Array(n);
        for (let i = 0; i < n; i++) f[i] = Number((values as ArrayLike<number>)[i]);
        block(hit.index, n, Buffer.from(f.buffer, f.byteOffset, f.byteLength));
      }
    },
    setProp(key, value) {
      if (closed) throw new Error('The log is already closed.');
      const b = Buffer.from(JSON.stringify({ [key]: value }), 'utf8');
      block(PROPS_BLOCK, b.length, b);
      header.props[key] = value;
    },
    close() {
      if (closed) return;
      closed = true;
      fs.closeSync(fd);
    },
  };
}
