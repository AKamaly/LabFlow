// Database nodes: SQLite and Postgres. Values always bind as parameters (? for SQLite, $1 for Postgres);
// there is no node that builds SQL text from values. Category "Files" because the catalog has no data category yet.
import { z } from 'zod';
import { openPostgres } from '../../io/db/postgres';
import { assertNoPassword, parseConnection } from '../../io/db/secrets';
import { openSqlite } from '../../io/db/sqlite';
import { placeholder, type DbConnection, type DbValue } from '../../io/db/types';
import type { NodeContext, NodeDef, NodeRegistry } from '../registry';
import { dropHandle, getHandle, putHandle } from './handles';

const S = { k: 'string' } as const;
const REF = { k: 'session' } as const;

/**
 * How a db.open node turns what it was given into a full connection string. The engine host installs a resolver that
 * knows the project's aliases and the passwords (resolved in main, where the Keychain is). The default accepts
 * sqlite: and password-free postgres:// strings only.
 */
export type DbResolver = (nameOrConnection: string) => Promise<string> | string;
const defaultResolver: DbResolver = (s) => {
  const text = s.trim();
  if (!/^(sqlite:|postgres(ql)?:\/\/)/i.test(text)) throw new Error(`There is no project alias named "${text}". Add it to the project, or use a sqlite: or postgres:// connection.`);
  assertNoPassword(text);
  return text;
};
let resolver: DbResolver = defaultResolver;
/** Installs a resolver, or restores the default with null. */
export function setDbResolver(fn: DbResolver | null): void {
  resolver = fn ?? defaultResolver;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_$]*$/;
function quoteIdent(name: string, what: string): string {
  if (!IDENT.test(name)) throw new Error(`"${name}" is not a valid ${what} name. Use letters, digits and underscores, starting with a letter or underscore.`);
  return `"${name}"`;
}
function quoteTable(name: string): string {
  const parts = name.split('.');
  if (parts.length > 2) throw new Error(`"${name}" is not a valid table name.`);
  return parts.map((p) => quoteIdent(p, 'table')).join('.');
}

function toParam(v: unknown, where: string): DbValue {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint' || typeof v === 'boolean') return v;
  if (v instanceof Uint8Array) return v;
  throw new Error(`${where} must be a text, number or true or false value, not ${Array.isArray(v) ? 'a list' : 'a record'}.`);
}
const toParams = (list: unknown): DbValue[] => {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw new Error('The parameters must be a list.');
  return list.map((v, i) => toParam(v, `Parameter ${i + 1}`));
};

const conn = (ref: unknown): DbConnection => getHandle<DbConnection>('db', ref);

/** A value as the text a table cell shows. NULL is an empty cell. */
function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Uint8Array || Buffer.isBuffer(v)) return `<${v.length} bytes>`;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** A value as JSON keeps its type: numbers stay numbers, NULL stays null, big integers become text, blobs become base64. */
function typedValue(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
  if (v instanceof Uint8Array || Buffer.isBuffer(v)) return { $blob: Buffer.from(v).toString('base64') };
  if (v instanceof Date) return v.toISOString();
  return v;
}

const open: NodeDef = {
  kind: 'db.open', title: 'Open Database', category: 'Files', aliases: ['open database', 'connect', 'sqlite', 'postgres', 'sql connect'], glyph: 'db',
  inputs: [{ id: 'connection', label: 'connection or alias', type: S }],
  outputs: [{ id: 'ref', label: 'database', type: REF }], effects: 'io',
  doc: 'Opens a SQLite or Postgres database. Give a connection string (sqlite:///absolute/path.db, sqlite:relative.db taken from the program folder, or postgres://user@host:5432/dbname) or the name of a project alias. A password is never part of a program: it is kept in the Keychain under the alias, and a connection string with a password in it is refused. A SQLite file is created if it does not exist.',
  evaluate: async (i, ctx: NodeContext) => {
    const full = await resolver(String(i.connection ?? ''));
    const p = parseConnection(full);
    const c = p.kind === 'sqlite' ? openSqlite(p.path, ctx.programDir) : await openPostgres(full, ctx.signal);
    return { ref: putHandle('db', ctx.runId, c, () => c.close()) };
  },
};

const PARAMS = { arrayOf: { any: true } } as const;

const exec: NodeDef = {
  kind: 'db.exec', title: 'Run SQL Statement', category: 'Files', aliases: ['execute sql', 'sql exec', 'create table', 'update', 'delete rows'], glyph: 'sql',
  inputs: [
    { id: 'ref', label: 'database', type: REF },
    { id: 'sql', label: 'SQL', type: S },
    { id: 'params', label: 'parameters', type: PARAMS, optional: true },
  ],
  outputs: [{ id: 'ref', label: 'database', type: REF }, { id: 'changes', label: 'rows changed', type: { k: 'f64' } }], effects: 'io',
  doc: 'Runs a statement that returns no rows, such as CREATE TABLE, UPDATE or DELETE. Put values in the parameters list and mark their places in the SQL with ? for SQLite or $1, $2 and so on for Postgres. Parameters are always bound as values, never pasted into the SQL. Gives the number of rows changed.',
  evaluate: async (i) => {
    const c = conn(i.ref);
    const r = await c.exec(String(i.sql), toParams(i.params));
    return { ref: i.ref, changes: r.changes };
  },
};

const query: NodeDef = {
  kind: 'db.query', title: 'Run SQL Query', category: 'Files', aliases: ['select', 'sql query', 'read rows', 'fetch'], glyph: 'sql?',
  inputs: [
    { id: 'ref', label: 'database', type: REF },
    { id: 'sql', label: 'SQL', type: S },
    { id: 'params', label: 'parameters', type: PARAMS, optional: true },
  ],
  outputs: [
    { id: 'ref', label: 'database', type: REF },
    { id: 'columns', label: 'columns', type: { k: 'array', of: S } },
    { id: 'rows', label: 'rows', type: { k: 'array', of: { k: 'array', of: S } } },
    { id: 'typed', label: 'typed rows (JSON)', type: S },
  ], effects: 'io',
  doc: 'Runs a SELECT and gives the column names, the rows as a table of text (an empty cell for NULL), and the same rows as JSON text with real types: a list of objects keyed by column, where numbers stay numbers and NULL stays null. Parameters bind with ? for SQLite or $1, $2 for Postgres.',
  evaluate: async (i) => {
    const c = conn(i.ref);
    const r = await c.query(String(i.sql), toParams(i.params));
    const typed = r.rows.map((row) => Object.fromEntries(r.columns.map((name, n) => [name, typedValue(row[n])])));
    return { ref: i.ref, columns: r.columns, rows: r.rows.map((row) => row.map(cellText)), typed: JSON.stringify(typed) };
  },
};

const insert: NodeDef = {
  kind: 'db.insert', title: 'Insert Record', category: 'Files', aliases: ['insert row', 'sql insert', 'add row', 'store record'], glyph: 'sql+',
  inputs: [
    { id: 'ref', label: 'database', type: REF },
    { id: 'table', label: 'table', type: S },
    { id: 'record', label: 'record', type: { any: true } },
  ],
  outputs: [{ id: 'ref', label: 'database', type: REF }, { id: 'changes', label: 'rows changed', type: { k: 'f64' } }], effects: 'io',
  doc: 'Inserts one row into a table. The field names of the record become the column names and the field values are bound as parameters. Table and field names may use letters, digits and underscores only, and a table may carry a schema prefix such as public.results. Fields must hold text, numbers or true or false.',
  evaluate: async (i) => {
    const c = conn(i.ref);
    const rec = i.record as Record<string, unknown> | null;
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) throw new Error('Insert Record needs a record on its record input.');
    const names = Object.keys(rec);
    if (!names.length) throw new Error('The record has no fields to insert.');
    const cols = names.map((n) => quoteIdent(n, 'column')).join(', ');
    const marks = names.map((_n, n) => placeholder(c.dialect, n + 1)).join(', ');
    const params = names.map((n) => toParam(rec[n], `Field "${n}"`));
    const r = await c.exec(`INSERT INTO ${quoteTable(String(i.table))} (${cols}) VALUES (${marks})`, params);
    return { ref: i.ref, changes: r.changes };
  },
};

const tx = (kind: 'begin' | 'commit' | 'rollback', title: string, aliases: string[], doc: string): NodeDef => ({
  kind: `db.${kind}`, title, category: 'Files', aliases, glyph: kind === 'begin' ? 'tx(' : kind === 'commit' ? 'tx)' : 'tx<',
  inputs: [{ id: 'ref', label: 'database', type: REF }],
  outputs: [{ id: 'ref', label: 'database', type: REF }], effects: 'io', doc,
  evaluate: async (i) => {
    const c = conn(i.ref);
    if (kind === 'begin') {
      if (c.inTransaction) throw new Error('A transaction is already open on this connection. Commit or roll it back first.');
      await c.begin();
    } else {
      if (!c.inTransaction) throw new Error(`There is no open transaction to ${kind}. Run Begin Transaction first.`);
      await (kind === 'commit' ? c.commit() : c.rollback());
    }
    return { ref: i.ref };
  },
});

const close: NodeDef = {
  kind: 'db.close', title: 'Close Database', category: 'Files', aliases: ['disconnect', 'close connection'], glyph: 'db x',
  inputs: [{ id: 'ref', label: 'database', type: REF }], outputs: [], effects: 'io',
  doc: 'Closes a database connection. A transaction still open is rolled back, so commit first if you want to keep it.',
  evaluate: async (i) => {
    await dropHandle('db', i.ref);
    return {};
  },
};

export function registerDb(reg: NodeRegistry): void {
  for (const d of [
    open, exec, query, insert,
    tx('begin', 'Begin Transaction', ['begin', 'start transaction'], 'Starts a transaction. Statements after it are kept only when Commit Transaction runs; Roll Back Transaction undoes them.'),
    tx('commit', 'Commit Transaction', ['commit'], 'Makes everything since Begin Transaction permanent.'),
    tx('rollback', 'Roll Back Transaction', ['rollback', 'undo transaction'], 'Discards everything since Begin Transaction.'),
    close,
  ]) reg.register(d);
}
