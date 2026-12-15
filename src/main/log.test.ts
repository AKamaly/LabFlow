// The diagnostics log file rotates, redacts and never throws.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger, describeError, redact } from './log';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'lf-log-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('redact', () => {
  it('removes emails, tokens, secrets, URL queries and the home folder', () => {
    const home = '/Users/someone';
    const out = redact([
      'user a.b@example.com signed in',
      'Authorization: Bearer abc.def.ghi',
      '{"password":"hunter2","token": "t0ps3cret"}',
      'api_key=XYZ123',
      'key sk-ant-REDACTEDREDACTED0123 here',
      'ghp_0123456789abcdefABCDEF0123456789 and AIzaSyA0123456789012345678901234567890',
      'hash 0123456789abcdef0123456789abcdef01',
      'https://app.example.com/cb?code=SECRET&state=1',
      `/Users/someone/Documents/LabFlow/My Program.lfp`,
    ].join('\n'), home);
    for (const bad of ['a.b@example.com', 'abc.def.ghi', 'hunter2', 't0ps3cret', 'XYZ123', 'sk-ant-', 'ghp_', 'AIza', '0123456789abcdef0123456789abcdef01', 'SECRET', '/Users/someone']) {
      expect(out).not.toContain(bad);
    }
    expect(out).toContain('<email>');
    expect(out).toContain('https://app.example.com/cb');
    expect(out).toContain('~/Documents/LabFlow/My Program.lfp');
  });

  it('leaves ordinary messages alone', () => {
    const s = 'Run engine heap cap: 4096 MB. Skipping the packs folder; press any key to continue.';
    expect(redact(s)).toBe(s);
  });
});

describe('createLogger', () => {
  it('writes timestamped lines and reads them back as a tail', () => {
    const dir = tmp();
    const log = createLogger({ dir, now: () => new Date('2026-12-14T10:00:00Z') });
    log.write('info', 'main', 'started');
    log.write('error', 'engine', 'line one\nline two');
    expect(readFileSync(join(dir, 'labflow.log'), 'utf8')).toBe(
      '2026-12-14T10:00:00.000Z info  [main] started\n2026-12-14T10:00:00.000Z error [engine] line one | line two\n');
    expect(log.tail(1)).toEqual(['2026-12-14T10:00:00.000Z error [engine] line one | line two']);
  });

  it('rotates past the size limit and keeps a fixed number of old files', () => {
    const dir = tmp();
    let t = 0;
    const log = createLogger({ dir, maxBytes: 200, keep: 2, ratePerSecond: 1000, now: () => new Date(1_800_000_000_000 + t++ * 1000) });
    for (let i = 0; i < 40; i++) log.write('info', 'main', `message number ${i} with some padding`);
    expect(existsSync(join(dir, 'labflow.log'))).toBe(true);
    expect(existsSync(join(dir, 'labflow.1.log'))).toBe(true);
    expect(existsSync(join(dir, 'labflow.2.log'))).toBe(true);
    expect(existsSync(join(dir, 'labflow.3.log'))).toBe(false);
    expect(readFileSync(join(dir, 'labflow.log'), 'utf8').length).toBeLessThanOrEqual(200);
    expect(log.tail(3).at(-1)).toMatch(/message number 39/);
  });

  it('drops a flood from one source and says how many lines it dropped', () => {
    const dir = tmp();
    let ms = 1_800_000_000_000;
    const log = createLogger({ dir, ratePerSecond: 3, now: () => new Date(ms) });
    for (let i = 0; i < 10; i++) log.write('info', 'engine', `spam ${i}`);
    ms += 1000;
    log.write('info', 'engine', 'next second');
    const text = readFileSync(join(dir, 'labflow.log'), 'utf8');
    expect(text.match(/spam/g)).toHaveLength(3);
    expect(text).toContain('7 more lines dropped');
    expect(text).toContain('next second');
  });

  it('cuts very long lines and never throws when the folder cannot be written', () => {
    const dir = tmp();
    const log = createLogger({ dir, maxLine: 10 });
    log.write('info', 'main', 'ab '.repeat(20));
    expect(readFileSync(join(dir, 'labflow.log'), 'utf8')).toContain('ab ab ab a... (cut)');
    const bad = createLogger({ dir: join(dir, 'labflow.log', 'nested') });   // a file, not a folder
    expect(() => bad.write('error', 'main', 'still fine')).not.toThrow();
    expect(bad.tail()).toEqual([]);
  });
});

describe('describeError', () => {
  it('gives the name, message and a few stack frames on one line', () => {
    const s = describeError(new TypeError('bad thing'));
    expect(s).toMatch(/^TypeError: bad thing \| at /);
    expect(describeError('text')).toBe('text');
    expect(describeError({ a: 1 })).toBe('{"a":1}');
  });
});
