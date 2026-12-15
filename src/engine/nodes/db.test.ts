import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { resolveConnection } from '../../io/db/secrets';
import { setDbResolver } from './db';
import { closeRunHandles, openHandleCount } from './handles';
import { runAsync } from './test-helpers';

const dir = fs.mkdtempSync(join(os.tmpdir(), 'lfdb-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
afterEach(() => setDbResolver(null));

const PG = process.env.LF_TEST_PG;

/** The same checks against either database. `mark` is the parameter placeholder for the first parameter. */
function suite(label: string, connect: () => Promise<string>, mark: (n: number) => string, table: string, create: string) {
  describe(label, () => {
    let ref: string;
    beforeAll(async () => {
      ref = (await runAsync('db.open', { connection: await connect() })).ref;
      await runAsync('db.exec', { ref, sql: `DROP TABLE IF EXISTS ${table}` });
      await runAsync('db.exec', { ref, sql: create });
    });
    afterAll(async () => {
      await runAsync('db.exec', { ref, sql: `DROP TABLE IF EXISTS ${table}` });
      await runAsync('db.close', { ref });
    });
    const count = async () => JSON.parse((await runAsync('db.query', { ref, sql: `SELECT COUNT(*) AS n FROM ${table}` })).typed)[0].n;

    it('insert a record then query returns it', async () => {
      const ins = await runAsync('db.insert', { ref, table, record: { name: 'dut-1', volts: 3.3, pass: true, note: null } });
      expect(ins.changes).toBe(1);
      const q = await runAsync('db.query', { ref, sql: `SELECT name, volts, note FROM ${table} WHERE name = ${mark(1)}`, params: ['dut-1'] });
      expect(q.columns).toEqual(['name', 'volts', 'note']);
      expect(q.rows).toEqual([['dut-1', '3.3', '']]);
      expect(JSON.parse(q.typed)).toEqual([{ name: 'dut-1', volts: 3.3, note: null }]);
    });

    it('rollback discards the insert, commit keeps it', async () => {
      const before = await count();
      await runAsync('db.begin', { ref });
      await runAsync('db.insert', { ref, table, record: { name: 'tmp', volts: 1 } });
      expect(await count()).toBe(before + 1);
      await runAsync('db.rollback', { ref });
      expect(await count()).toBe(before);
      await runAsync('db.begin', { ref });
      await runAsync('db.insert', { ref, table, record: { name: 'kept', volts: 2 } });
      await runAsync('db.commit', { ref });
      expect(await count()).toBe(before + 1);
    });

    it('params bind: a value "1); DROP TABLE t; --" is stored as text', async () => {
      const evil = '1); DROP TABLE t; --';
      await runAsync('db.exec', { ref, sql: `INSERT INTO ${table} (name, volts) VALUES (${mark(1)}, ${mark(2)})`, params: [evil, 5] });
      await runAsync('db.insert', { ref, table, record: { name: `${evil}2`, volts: 6 } });
      const q = await runAsync('db.query', { ref, sql: `SELECT name FROM ${table} WHERE name LIKE ${mark(1)} ORDER BY name`, params: ['1)%'] });
      expect(q.rows).toEqual([[evil], [`${evil}2`]]);
      await expect(count()).resolves.toBeGreaterThan(0);   // the table still exists
    });

    it('db.exec reports rows changed', async () => {
      const r = await runAsync('db.exec', { ref, sql: `UPDATE ${table} SET volts = ${mark(1)} WHERE name = ${mark(2)}`, params: [9, 'dut-1'] });
      expect(r.changes).toBe(1);
    });

    it('refuses bad names, empty records, misplaced transactions and SQL errors with plain messages', async () => {
      await expect(runAsync('db.insert', { ref, table: 'x; DROP TABLE y', record: { a: 1 } })).rejects.toThrow(/not a valid table name/);
      await expect(runAsync('db.insert', { ref, table, record: { 'a"b': 1 } })).rejects.toThrow(/not a valid column name/);
      await expect(runAsync('db.insert', { ref, table, record: {} })).rejects.toThrow(/no fields/);
      await expect(runAsync('db.insert', { ref, table, record: { name: ['a'] } })).rejects.toThrow(/not a list/);
      await expect(runAsync('db.commit', { ref })).rejects.toThrow(/no open transaction/);
      await expect(runAsync('db.query', { ref, sql: 'SELECT * FROM no_such_table_xyz' })).rejects.toThrow(/no_such_table_xyz/);
      await runAsync('db.begin', { ref });
      await expect(runAsync('db.begin', { ref })).rejects.toThrow(/already open/);
      await runAsync('db.rollback', { ref });
    });
  });
}

suite('SQLite', async () => `sqlite:///${join(dir, 'a.db')}`, () => '?', 't',
  'CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, volts REAL, pass INTEGER, note TEXT)');

describe('SQLite specifics', () => {
  it('a relative path is taken from the program folder, and the file is created', async () => {
    const { ref } = await runAsync('db.open', { connection: 'sqlite:rel.db' }, {}, { programDir: dir });
    await runAsync('db.exec', { ref, sql: 'CREATE TABLE r (a)' });
    await runAsync('db.close', { ref });
    expect(fs.existsSync(join(dir, 'rel.db'))).toBe(true);
  });

  it('closing with a transaction open rolls it back, and a closed handle is refused', async () => {
    const path = join(dir, 'close.db');
    const { ref } = await runAsync('db.open', { connection: `sqlite:///${path}` });
    await runAsync('db.exec', { ref, sql: 'CREATE TABLE c (a)' });
    await runAsync('db.begin', { ref });
    await runAsync('db.exec', { ref, sql: 'INSERT INTO c VALUES (1)' });
    await runAsync('db.close', { ref });
    await expect(runAsync('db.query', { ref, sql: 'SELECT 1' })).rejects.toThrow(/not open/);
    const again = await runAsync('db.open', { connection: `sqlite:///${path}` });
    expect((await runAsync('db.query', { ref: again.ref, sql: 'SELECT COUNT(*) FROM c' })).rows).toEqual([['0']]);
    await runAsync('db.close', { ref: again.ref });
  });

  it('big integers and blobs keep their type in the typed output', async () => {
    const { ref } = await runAsync('db.open', { connection: 'sqlite::memory:' });
    const q = await runAsync('db.query', { ref, sql: "SELECT 9007199254740993 AS big, 7 AS small, x'0102' AS b, NULL AS n" });
    expect(JSON.parse(q.typed)).toEqual([{ big: '9007199254740993', small: 7, b: { $blob: 'AQI=' }, n: null }]);
    expect(q.rows).toEqual([['9007199254740993', '7', '<2 bytes>', '']]);
    await runAsync('db.close', { ref });
  });

  it('refuses a connection string with a password, and an unknown alias', async () => {
    await expect(runAsync('db.open', { connection: 'postgres://sam:hunter2@localhost/db' })).rejects.toThrow(/Keychain/);
    await expect(runAsync('db.open', { connection: 'staging' })).rejects.toThrow(/no project alias named "staging"/);
  });

  it('an alias resolves through the installed resolver', async () => {
    setDbResolver((s) => resolveConnection(s, [{ alias: 'bench', connection: `sqlite:///${join(dir, 'alias.db')}` }]));
    const { ref } = await runAsync('db.open', { connection: 'bench' });
    await runAsync('db.exec', { ref, sql: 'CREATE TABLE a (x)' });
    expect(fs.existsSync(join(dir, 'alias.db'))).toBe(true);
    await runAsync('db.close', { ref });
  });

  it('closeRunHandles closes what a run left open', async () => {
    const before = openHandleCount();
    await runAsync('db.open', { connection: 'sqlite::memory:' }, {}, { runId: 'leaky' });
    expect(openHandleCount()).toBe(before + 1);
    await closeRunHandles('leaky');
    expect(openHandleCount()).toBe(before);
  });
});

// NOT RUN unless LF_TEST_PG names a throwaway database, e.g. postgres://user@127.0.0.1:5432/lftest
describe.skipIf(!PG)('Postgres', () => {
  suite('Postgres (LF_TEST_PG)', async () => PG!, (n) => `$${n}`, 'lf_t',
    'CREATE TABLE lf_t (id SERIAL PRIMARY KEY, name TEXT, volts DOUBLE PRECISION, pass BOOLEAN, note TEXT)');

  it('a connection failure names the problem and never repeats the password', async () => {
    setDbResolver((s) => s);
    await expect(runAsync('db.open', { connection: 'postgres://sam:sup3rsecret@127.0.0.1:1/none' })).rejects.toThrow(/Could not connect to Postgres/);
    await runAsync('db.open', { connection: 'postgres://sam:sup3rsecret@127.0.0.1:1/none' }).catch((e) => expect(String(e.message)).not.toContain('sup3rsecret'));
  });
});
