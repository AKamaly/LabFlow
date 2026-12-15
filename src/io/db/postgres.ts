// Postgres through `pg` (pure JS). One client per connection, so a transaction stays on one session.
import pg from 'pg';
import type { DbConnection, DbValue } from './types';

const bindable = (v: DbValue): unknown => (typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? Buffer.from(v) : v);

export async function openPostgres(connectionString: string, signal?: AbortSignal): Promise<DbConnection> {
  // int8 (COUNT(*), bigserial) arrives as text by default. Read it as a big integer so typed output keeps it a number
  // when it fits. numeric stays text, because a float would lose digits.
  const types = { getTypeParser: ((oid: number, format?: any) => (oid === 20 ? (v: string) => BigInt(v) : pg.types.getTypeParser(oid, format))) as typeof pg.types.getTypeParser };
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000, types });
  // An unhandled 'error' event (server restart, dropped link) would crash the engine process.
  let lastError: Error | undefined;
  client.on('error', (e) => { lastError = e; });
  const abortable = <T>(p: Promise<T>): Promise<T> => {
    if (!signal) return p;
    if (signal.aborted) return Promise.reject(new Error('Aborted.'));
    return new Promise<T>((res, rej) => {
      const onAbort = () => { client.end().catch(() => {}); rej(new Error('Aborted.')); };
      signal.addEventListener('abort', onAbort, { once: true });
      p.then((v) => { signal.removeEventListener('abort', onAbort); res(v); }, (e) => { signal.removeEventListener('abort', onAbort); rej(e); });
    });
  };
  try {
    await abortable(client.connect());
  } catch (e: any) {
    await client.end().catch(() => {});
    throw new Error(`Could not connect to Postgres: ${cleanMessage(e, connectionString)}`);
  }
  let tx = false;
  let closed = false;
  const run = async (sql: string, params: DbValue[]) => {
    if (closed) throw new Error('The database connection is closed.');
    try {
      return await abortable(client.query({ text: sql, values: params.map(bindable) as any[], rowMode: 'array' }));
    } catch (e: any) {
      throw new Error(cleanMessage(lastError && !e?.code ? lastError : e, connectionString));
    }
  };
  return {
    dialect: 'postgres',
    get inTransaction() { return tx; },
    async exec(sql, params) {
      const r = await run(sql, params);
      return { changes: r.rowCount ?? 0 };
    },
    async query(sql, params) {
      const r = await run(sql, params);
      return { columns: r.fields.map((f) => f.name), rows: r.rows as unknown[][] };
    },
    async begin() { await run('BEGIN', []); tx = true; },
    async commit() { await run('COMMIT', []); tx = false; },
    async rollback() { await run('ROLLBACK', []); tx = false; },
    async close() {
      if (closed) return;
      closed = true;
      await client.end().catch(() => {});
    },
  };
}

/** An error message that never repeats the password from the connection string. */
function cleanMessage(e: any, connectionString: string): string {
  let msg = String(e?.message || e?.errors?.[0]?.message || e?.code || e);
  try {
    const pw = decodeURIComponent(new URL(connectionString).password);
    if (pw) msg = msg.split(pw).join('***');
  } catch { /* not a URL */ }
  return msg;
}
