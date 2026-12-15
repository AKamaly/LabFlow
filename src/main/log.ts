// Diagnostics log: one rotating text file in app.getPath('logs'), so Help > Show Log Folder holds
// something to attach. Main, the engine process (its stdout and stderr) and renderer errors all write here.
// Lines are redacted as they are written and again when shown (Copy Diagnostics), and each line is cut short.
// No Electron import: it unit-tests with a temp folder.
import fs from 'node:fs';
import { join } from 'node:path';

export type LogLevel = 'info' | 'warn' | 'error';
export type LogSource = 'main' | 'engine' | 'renderer';

export interface Logger {
  readonly file: string;
  write(level: LogLevel, source: LogSource, message: string): void;
  /** The last `lines` lines across the current and the previous file, redacted. */
  tail(lines?: number): string[];
}

export interface LoggerOptions {
  dir: string;
  /** Base name; rotated copies are `<name>.1.log`, `<name>.2.log`. Default 'labflow'. */
  name?: string;
  /** Rotate when the file would pass this size. Default 1 MB. */
  maxBytes?: number;
  /** Rotated copies kept. Default 3. */
  keep?: number;
  /** Longest line kept, in characters. Default 2000. */
  maxLine?: number;
  /** Lines per second per source before the rest of that second is dropped (a pack printing in a loop). Default 50. */
  ratePerSecond?: number;
  /** The user's home folder, shown as ~ so the log carries no user name. */
  home?: string;
  now?: () => Date;
}

/**
 * Removes what must never leave the machine in a log: email addresses, bearer and API tokens, long secrets, URL query
 * strings, and the home folder (it carries the user name).
 */
export function redact(text: string, home?: string): string {
  let s = text;
  if (home && home.length > 1) s = s.split(home).join('~');
  return s
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>')
    .replace(/\b(Bearer|Basic)\s+[^\s"',;]+/g, '$1 <redacted>')
    .replace(/\b(token|access_token|refresh_token|apikey|api_key|api-key|key|secret|password|passwd|pwd|authorization)("?\s*[:=]\s*"?)[^\s"',;]+/gi, '$1$2<redacted>')
    .replace(/\b(?:sk-|sk_|pk_|rk_|ghp_|gho_|ghs_|github_pat_|xox[abprs]-|ya29\.)[-_A-Za-z0-9.]{8,}|\bAIza[-_A-Za-z0-9]{30,}/g, '<redacted>')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '<redacted>')   // JWTs
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '<redacted>')
    .replace(/\b[A-Za-z0-9+_-]{40,}={0,2}/g, '<redacted>')
    .replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g, '$1');
}

export function createLogger(o: LoggerOptions): Logger {
  const name = o.name ?? 'labflow';
  const file = join(o.dir, `${name}.log`);
  const rotated = (n: number) => join(o.dir, `${name}.${n}.log`);
  const maxBytes = o.maxBytes ?? 1024 * 1024;
  const keep = o.keep ?? 3;
  const maxLine = o.maxLine ?? 2000;
  const rate = o.ratePerSecond ?? 50;
  const now = o.now ?? (() => new Date());
  let size = -1;
  let ready = false;
  let broken = false;
  const window = new Map<LogSource, { second: number; count: number; dropped: number }>();

  const ensure = () => {
    if (ready) return;
    fs.mkdirSync(o.dir, { recursive: true });
    try {
      size = fs.statSync(file).size;
    } catch {
      size = 0;
    }
    ready = true;
  };
  const rotate = () => {
    for (let n = keep; n >= 1; n--) {
      const from = n === 1 ? file : rotated(n - 1);
      try {
        if (n === keep) fs.rmSync(rotated(n), { force: true });
        if (fs.existsSync(from)) fs.renameSync(from, rotated(n));
      } catch { /* a locked file: keep writing to the current one */ }
    }
    size = 0;
  };
  const append = (line: string) => {
    if (broken) return;
    try {
      ensure();
      const bytes = Buffer.byteLength(line);
      if (size > 0 && size + bytes > maxBytes) rotate();
      fs.appendFileSync(file, line);
      size += bytes;
    } catch {
      // A read-only or full disk must never take the app down; the log just stops.
      broken = true;
    }
  };

  return {
    file,
    write(level, source, message) {
      const at = now();
      const second = Math.floor(at.getTime() / 1000);
      let w = window.get(source);
      if (!w || w.second !== second) {
        if (w && w.dropped) append(`${at.toISOString()} warn  [${source}] ${w.dropped} more lines dropped (too many in one second)\n`);
        w = { second, count: 0, dropped: 0 };
        window.set(source, w);
      }
      if (++w.count > rate) {
        w.dropped++;
        return;
      }
      let text = redact(String(message), o.home).replace(/\r?\n/g, ' | ');
      if (text.length > maxLine) text = `${text.slice(0, maxLine)}... (cut)`;
      append(`${at.toISOString()} ${level.padEnd(5)} [${source}] ${text}\n`);
    },
    tail(lines = 200) {
      const read = (p: string) => {
        try {
          return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean);
        } catch {
          return [];
        }
      };
      let out = read(file);
      if (out.length < lines) out = [...read(rotated(1)), ...out];
      return out.slice(-lines).map((l) => redact(l, o.home));
    },
  };
}

/** Error to one log line: the message and the first stack frames. */
export function describeError(e: unknown): string {
  if (e instanceof Error) {
    const stack = (e.stack ?? '').split('\n').slice(1, 6).map((l) => l.trim()).join(' | ');
    return stack ? `${e.name}: ${e.message} | ${stack}` : `${e.name}: ${e.message}`;
  }
  return typeof e === 'string' ? e : (() => {
    try {
      return JSON.stringify(e);
    } catch {
      return String(e);
    }
  })();
}
