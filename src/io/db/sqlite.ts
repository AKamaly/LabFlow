// SQLite through Node's built-in node:sqlite. It loads in Electron's utility process (checked on Electron 44.5.1,
// Node 24.21.0). No native module to rebuild.
import { isAbsolute, resolve } from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import type { DbConnection, DbValue } from './types';

function loadSqlite(): typeof import('node:sqlite') {
  // process.getBuiltinModule keeps bundlers and test runners from trying to resolve the module themselves.
  const m = (process as any).getBuiltinModule?.('node:sqlite');
  if (!m) throw new Error('This build of LabFlow has no built-in SQLite support (node:sqlite needs Node 22.5 or newer).');
  return m;
}

const bindable = (v: DbValue): string | number | bigint | null | Uint8Array => (typeof v === 'boolean' ? (v ? 1 : 0) : v);

export function openSqlite(path: string, baseDir: string): DbConnection {
  const { DatabaseSync } = loadSqlite();
  const target = path === ':memory:' ? path : isAbsolute(path) ? path : resolve(baseDir, path);
  const db: DatabaseSyncType = new DatabaseSync(target);
  let tx = false;
  let closed = false;
  const live = () => {
    if (closed) throw new Error('The database connection is closed.');
    return db;
  };
  return {
    dialect: 'sqlite',
    get inTransaction() { return tx; },
    async exec(sql, params) {
      const r = live().prepare(sql).run(...params.map(bindable));
      return { changes: Number(r.changes) };
    },
    async query(sql, params) {
      const stmt = live().prepare(sql);
      const columns = stmt.columns().map((c) => c.name);
      stmt.setReadBigInts(true);
      const rows = stmt.all(...params.map(bindable)) as Record<string, unknown>[];
      return { columns, rows: rows.map((r) => columns.map((c) => r[c])) };
    },
    async begin() { live().exec('BEGIN'); tx = true; },
    async commit() { live().exec('COMMIT'); tx = false; },
    async rollback() { live().exec('ROLLBACK'); tx = false; },
    async close() {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}
