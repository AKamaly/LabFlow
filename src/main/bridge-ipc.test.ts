import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ ipcMain: { handle: () => undefined } }));
import { SecretStore } from '../io/db/secrets';
import { bridgeResource, bridgeTokenService, tokenHint } from './bridge-ipc';

const fakeSafe = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(`enc:${s}`),
  decryptString: (b: Buffer) => b.toString().replace(/^enc:/, ''),
};
const store = () => new SecretStore({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lf-br-')), 'secrets.json'), safeStorage: fakeSafe });

describe('LabVIEW bridge tokens (I13)', () => {
  it('reads both address forms', () => {
    expect(bridgeResource('LVBRIDGE::lab-pc::3363')).toBe('LVBRIDGE::lab-pc::3363');
    expect(bridgeResource(' lab-pc:3363 ')).toBe('LVBRIDGE::lab-pc::3363');
    expect(bridgeResource('lab-pc')).toBeNull();
    expect(bridgeResource('lab-pc:99999')).toBeNull();
  });

  it('sets, lists without the token, and clears', () => {
    const s = store();
    const svc = bridgeTokenService(s);
    const long = 'abcdefghijklmnop-WXYZ';
    expect(svc.set('Lab-PC:3363', long)).toEqual({ host: 'lab-pc', port: 3363, hint: 'Saved, ends in WXYZ' });
    svc.set('LVBRIDGE::10.0.0.5::80', 'short');
    const listed = svc.list();
    expect(listed).toEqual([{ host: '10.0.0.5', port: 80, hint: 'Saved' }, { host: 'lab-pc', port: 3363, hint: 'Saved, ends in WXYZ' }]);
    expect(JSON.stringify(listed)).not.toContain(long);
    expect(svc.tokenFor('LVBRIDGE::LAB-PC::3363')).toBe(long);
    expect(fs.readFileSync((s as unknown as { opts: { file: string } }).opts.file, 'utf8')).not.toContain(long);
    svc.clear('lab-pc:3363');
    expect(svc.list().map((b) => b.host)).toEqual(['10.0.0.5']);
    expect(() => svc.set('lab-pc', 'x')).toThrow(/host:port/);
    expect(() => svc.set('lab-pc:1', '  ')).toThrow(/Paste the token/);
    expect(tokenHint('0123456789abcdef')).toBe('Saved, ends in cdef');
  });
});
