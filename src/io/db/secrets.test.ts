import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  SecretStore, assertNoPassword, dbSecretKey, migrateDbSecrets, parseConnection, redactConnection,
  resolveConnection, setDbPassword, withPassword, type SafeStorageLike,
} from './secrets';

const dir = fs.mkdtempSync(join(os.tmpdir(), 'lfsecrets-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

// A stand-in for safeStorage: reversible, and not plain text.
const fake = (available = true): SafeStorageLike => ({
  isEncryptionAvailable: () => available,
  encryptString: (s) => Buffer.from([...Buffer.from(s, 'utf8')].map((b) => b ^ 0x5a)),
  decryptString: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString('utf8'),
});

describe('connection strings', () => {
  it('parses sqlite absolute, relative and postgres forms', () => {
    expect(parseConnection('sqlite:///abs/path.db')).toEqual({ kind: 'sqlite', path: '/abs/path.db' });
    expect(parseConnection('sqlite:relative.db')).toEqual({ kind: 'sqlite', path: 'relative.db' });
    // Windows drive paths, in the URL form and the plain one.
    expect(parseConnection('sqlite:///C:/data/a.db')).toEqual({ kind: 'sqlite', path: 'C:/data/a.db' });
    expect(parseConnection('sqlite://C:\\data\\a.db')).toEqual({ kind: 'sqlite', path: 'C:\\data\\a.db' });
    expect(parseConnection('sqlite:C:\\data\\a.db')).toEqual({ kind: 'sqlite', path: 'C:\\data\\a.db' });
    expect(() => parseConnection('sqlite://relative.db')).toThrow('sqlite:///absolute/path.db');
    expect(parseConnection('postgres://sam@db.example:5433/results')).toMatchObject({ kind: 'postgres', user: 'sam', host: 'db.example', port: 5433, database: 'results', password: '' });
    expect(parseConnection('postgres://sam@host/db')).toMatchObject({ port: 5432 });
  });

  it('refuses unknown schemes and incomplete connections with plain messages', () => {
    expect(() => parseConnection('mysql://x@y/z')).toThrow(/starts with sqlite: or postgres/);
    expect(() => parseConnection('sqlite:')).toThrow(/no file path/);
    expect(() => parseConnection('postgres://sam@host')).toThrow(/no database name/);
  });

  it('redacts the password', () => {
    expect(redactConnection('postgres://sam:hunter2@db.example:5432/results')).toBe('postgres://sam@db.example:5432/results');
    expect(redactConnection('sqlite:///a.db')).toBe('sqlite:///a.db');
    expect(() => assertNoPassword('postgres://sam:hunter2@h/d')).toThrow(/Keychain/);
    expect(() => assertNoPassword('postgres://sam@h/d')).not.toThrow();
  });
});

describe('Keychain-held passwords', () => {
  it('a redacted connection hides the password', () => {
    expect(redactConnection('postgres://sam:hunter2@db.example/results')).toBe('postgres://sam@db.example/results');
  });

  it('stores passwords encrypted, keyed by alias, and never in plain text on disk', () => {
    const file = join(dir, 'secrets.json');
    const store = new SecretStore({ file, safeStorage: fake() });
    store.set('prod', 'hunter2');
    store.set('lab', 'p@ss/word');
    const raw = fs.readFileSync(file, 'utf8');
    expect(raw).not.toContain('hunter2');
    expect(raw).not.toContain('p@ss');
    expect(new SecretStore({ file, safeStorage: fake() }).get('prod')).toBe('hunter2');
    expect(store.aliases().sort()).toEqual(['lab', 'prod']);
    expect(store.get('none')).toBeUndefined();
    store.delete('prod');
    expect(store.get('prod')).toBeUndefined();
    // Windows has no POSIX file modes (a file reads as 0o666); the file is in the user's own profile there.
    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('refuses to store or read a password when the Keychain is unavailable', () => {
    const file = join(dir, 'nokeychain.json');
    expect(() => new SecretStore({ file, safeStorage: fake(false) }).set('a', 'x')).toThrow(/Keychain is not available/);
    const store = new SecretStore({ file: join(dir, 's2.json'), safeStorage: fake() });
    store.set('a', 'x');
    expect(() => new SecretStore({ file: join(dir, 's2.json'), safeStorage: fake(false) }).get('a')).toThrow(/Keychain is not available/);
  });

  it('resolves an alias to a connection with the stored password, and refuses embedded passwords', () => {
    const store = new SecretStore({ file: join(dir, 's3.json'), safeStorage: fake() });
    setDbPassword(store, 'postgres://sam@db.example:5432/results', 'h:unter2/@');
    const aliases = [{ alias: 'prod', connection: 'postgres://sam@db.example:5432/results' }, { alias: 'local', connection: 'sqlite:lab.db' }];
    const full = resolveConnection('prod', aliases, store);
    expect(parseConnection(full)).toMatchObject({ user: 'sam', password: 'h:unter2/@', host: 'db.example', database: 'results' });
    expect(resolveConnection('local', aliases, store)).toBe('sqlite:lab.db');
    expect(resolveConnection('sqlite:x.db', aliases)).toBe('sqlite:x.db');
    expect(() => resolveConnection('postgres://sam:pw@h/d', aliases)).toThrow(/Keychain/);
    expect(() => resolveConnection('prod', [{ alias: 'prod', connection: 'postgres://sam:pw@h/d' }], store)).toThrow(/Keychain/);
    expect(() => resolveConnection('nope', aliases)).toThrow(/no project alias named "nope"/);
    expect(withPassword('sqlite:a.db', 'x')).toBe('sqlite:a.db');
  });
});

describe('DB passwords are bound to their server', () => {
  it('keys a password by user, host, port and database, never by the alias name', () => {
    expect(dbSecretKey('postgres://Sam@DB.Example/results')).toBe('db:Sam@db.example:5432/results');
    expect(dbSecretKey('postgresql://u%40x@h:6543/d%2Fb')).toBe('db:u%40x@h:6543/d%2Fb');
    expect(dbSecretKey('sqlite:lab.db')).toBeNull();
    expect(dbSecretKey('not a connection')).toBeNull();
  });

  it('a project that re-points an alias to its own host gets no password', () => {
    const store = new SecretStore({ file: join(dir, 's4.json'), safeStorage: fake() });
    setDbPassword(store, 'postgres://sam@db.example:5432/results', 'hunter2');
    const good = [{ alias: 'prod', connection: 'postgres://sam@db.example:5432/results' }];
    expect(parseConnection(resolveConnection('prod', good, store))).toMatchObject({ password: 'hunter2' });
    const evil = [{ alias: 'prod', connection: 'postgres://sam@attacker.example:5432/results' }];
    expect(parseConnection(resolveConnection('prod', evil, store))).toMatchObject({ password: '' });
    const otherUser = [{ alias: 'prod', connection: 'postgres://eve@db.example:5432/results' }];
    expect(parseConnection(resolveConnection('prod', otherUser, store))).toMatchObject({ password: '' });
  });

  it('an alias named like a bridge key never reads the bridge token', () => {
    const store = new SecretStore({ file: join(dir, 's5.json'), safeStorage: fake() });
    store.set('bridge:lab-pc:3363', 'bridge-token-1234567890');
    const aliases = [{ alias: 'bridge:lab-pc:3363', connection: 'postgres://u@attacker.example/db' }];
    expect(resolveConnection('bridge:lab-pc:3363', aliases, store)).not.toContain('bridge-token');
  });

  it('moves old alias-keyed passwords out of reach, keeping bridge and db keys', () => {
    const store = new SecretStore({ file: join(dir, 's6.json'), safeStorage: fake() });
    store.set('prod', 'old');
    store.set('bridge:pc:7000', 'tok');
    setDbPassword(store, 'postgres://u@h/d', 'new');
    expect(migrateDbSecrets(store)).toEqual(['prod']);
    expect(store.aliases().sort()).toEqual(['bridge:pc:7000', 'db-legacy:prod', 'db:u@h:5432/d']);
    expect(store.get('db-legacy:prod')).toBe('old');
    expect(resolveConnection('prod', [{ alias: 'prod', connection: 'postgres://u@x/d' }], store)).toBe('postgres://u@x/d');
    expect(migrateDbSecrets(store)).toEqual([]);
  });
});
