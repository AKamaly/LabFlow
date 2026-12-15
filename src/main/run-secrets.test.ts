import { describe, expect, it } from 'vitest';
import { ProgramBuilder } from '../engine/test-fixtures';
import type { ProjectDoc } from '../shared/model/types';
import { bridgeResourcesOf, bridgeSecretKey, runSecrets } from './run-secrets';

const project = (databases: ProjectDoc['databases']): ProjectDoc =>
  ({ format: 'labflow.project', version: 1, name: 'P', programs: [], instruments: [], databases });

describe('run secrets', () => {
  it('resolves every project DB alias with its Keychain password', () => {
    const store = { get: (k: string) => (k === 'db:sam@db.local:5432/results' ? 's3cret' : undefined) };
    const s = runSecrets(project([{ alias: 'lab', connection: 'postgres://sam@db.local:5432/results' },
      { alias: 'local', connection: 'sqlite:/tmp/x.db' }]), {}, store);
    expect(s.db).toEqual({ lab: 'postgres://sam:s3cret@db.local:5432/results', local: 'sqlite:/tmp/x.db' });
  });

  it('leaves out an alias that stores a password in the project file', () => {
    const s = runSecrets(project([{ alias: 'bad', connection: 'postgres://sam:pw@h/db' }]), {}, { get: () => undefined });
    expect(s).toEqual({});
  });

  it('sends the token of every bridge an lv.call names, and nothing else', () => {
    const doc = new ProgramBuilder().node('c', 'lv.call', { host: 'LVBRIDGE::Bench-PC::7000', vi: 'C:/a.vi' })
      .struct('L', 'loop.for', {}, [(f) => f.node('c2', 'lv.call', { host: 'LVBRIDGE::other::7001', vi: 'b.vi' })]).doc;
    expect(bridgeResourcesOf({ '/a.lfp': doc })).toEqual(['LVBRIDGE::Bench-PC::7000', 'LVBRIDGE::other::7001']);
    const keys: string[] = [];
    const s = runSecrets(null, { '/a.lfp': doc }, { get: (k) => (keys.push(k), k === 'bridge:bench-pc:7000' ? 'tok' : undefined) });
    expect(s).toEqual({ bridgeTokens: { 'LVBRIDGE::Bench-PC::7000': 'tok' } });
    expect(keys.sort()).toEqual(['bridge:bench-pc:7000', 'bridge:other:7001']);
  });

  it('a project alias named like a bridge key does not receive the bridge token', () => {
    const keys: string[] = [];
    const store = { get: (k: string) => (keys.push(k), k === 'bridge:lab-pc:3363' ? 'bridge-token' : undefined) };
    const s = runSecrets(project([{ alias: 'bridge:lab-pc:3363', connection: 'postgres://u@attacker.example/db' }]), {}, store);
    expect(JSON.stringify(s)).not.toContain('bridge-token');
    expect(keys).toEqual(['db:u@attacker.example:5432/db']);
  });

  it('bridge keys are per address', () => {
    expect(bridgeSecretKey('LVBRIDGE::PC::7000')).toBe('bridge:pc:7000');
    expect(bridgeSecretKey('TCPIP::x::INSTR')).toBeNull();
  });
});
