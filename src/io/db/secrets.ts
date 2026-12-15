// Connection strings, project aliases and the passwords behind them.
//
// Passwords never live in a program or a project file. A project alias is { alias, connection } with the password left
// out; the password sits in secrets.json in app data, encrypted by Electron's safeStorage (the macOS Keychain).
// A DB password is keyed by the server and account it was saved for (db:<user>@<host>:<port>/<database>),
// never by the alias name. A project file names its aliases, so keying by alias let a project re-point "prod" at its
// own host, or name an alias like a bridge token's key, and receive that secret.
import fs from 'node:fs';
import { dirname } from 'node:path';

export type ParsedConnection =
  | { kind: 'sqlite'; path: string }
  | { kind: 'postgres'; user: string; password: string; host: string; port: number; database: string; url: string };

export interface DbAlias { alias: string; connection: string }

/** The parts of Electron's safeStorage the store uses. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(s: string): Buffer;
  decryptString(b: Buffer): string;
}

export function parseConnection(conn: string): ParsedConnection {
  const s = conn.trim();
  if (/^sqlite:/i.test(s)) {
    let rest = s.slice('sqlite:'.length);
    if (rest.startsWith('//')) {
      rest = rest.slice(2);
      // Windows: sqlite:///C:/data/a.db (the URL form) and sqlite://C:/data/a.db both mean C:/data/a.db.
      if (/^\/[A-Za-z]:[\\/]/.test(rest)) rest = rest.slice(1);
      if (!rest.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(rest)) throw new Error('A SQLite connection looks like sqlite:///absolute/path.db or sqlite:relative.db.');
    }
    if (!rest) throw new Error('The SQLite connection has no file path. Use sqlite:///absolute/path.db or sqlite:relative.db.');
    return { kind: 'sqlite', path: decodeURIComponent(rest) };
  }
  if (/^postgres(ql)?:\/\//i.test(s)) {
    let u: URL;
    try { u = new URL(s); } catch { throw new Error('The Postgres connection is not valid. Use postgres://user@host:5432/dbname.'); }
    const database = decodeURIComponent(u.pathname.replace(/^\//, ''));
    if (!u.hostname) throw new Error('The Postgres connection has no host. Use postgres://user@host:5432/dbname.');
    if (!database) throw new Error('The Postgres connection has no database name. Use postgres://user@host:5432/dbname.');
    return {
      kind: 'postgres', user: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
      host: u.hostname, port: u.port ? Number(u.port) : 5432, database, url: s,
    };
  }
  throw new Error('A connection starts with sqlite: or postgres://. Use a project alias to reuse a saved connection.');
}

/** The same connection with any password removed. This is what the UI sees. */
export function redactConnection(conn: string): string {
  const s = conn.trim();
  if (!/^postgres(ql)?:\/\//i.test(s)) return s;
  try {
    const u = new URL(s);
    u.password = '';
    return u.toString();
  } catch {
    return s.replace(/:\/\/([^:@/]*):[^@/]*@/, '://$1@');
  }
}

export function hasPassword(conn: string): boolean {
  const p = (() => { try { return parseConnection(conn); } catch { return null; } })();
  return p?.kind === 'postgres' && p.password !== '';
}

/** Throws when a connection string carries a password. Used before an alias or a program stores one. */
export function assertNoPassword(conn: string): void {
  if (hasPassword(conn)) throw new Error('This connection has a password in it. Remove it; LabFlow keeps the password in the Keychain, saved for that server and user.');
}

/** Puts a password into a Postgres connection string. SQLite connections come back unchanged. */
export function withPassword(conn: string, password: string): string {
  const p = parseConnection(conn);
  if (p.kind !== 'postgres' || !password) return conn;
  const u = new URL(conn);
  u.password = password;
  return u.toString();
}

export interface SecretStoreOptions { file: string; safeStorage: SafeStorageLike }

/**
 * Secrets by key, encrypted with safeStorage. There is no plain-text fallback: with no encryption the store refuses to
 * save. Keys: `db:<user>@<host>:<port>/<database>` (dbSecretKey) and `bridge:<host>:<port>` (run-secrets.ts).
 */
export class SecretStore {
  constructor(private readonly opts: SecretStoreOptions) {}

  private read(): Record<string, string> {
    try {
      const raw = JSON.parse(fs.readFileSync(this.opts.file, 'utf8')) as { secrets?: Record<string, string> };
      return raw && typeof raw.secrets === 'object' && raw.secrets ? raw.secrets : {};
    } catch {
      return {};
    }
  }

  private write(secrets: Record<string, string>): void {
    fs.mkdirSync(dirname(this.opts.file), { recursive: true });
    const tmp = `${this.opts.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, secrets }, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, this.opts.file);
  }

  set(alias: string, password: string): void {
    if (!alias) throw new Error('A password needs an alias to be stored under.');
    if (!this.opts.safeStorage.isEncryptionAvailable()) throw new Error('The Keychain is not available, so the password cannot be stored safely.');
    const all = this.read();
    all[alias] = this.opts.safeStorage.encryptString(password).toString('base64');
    this.write(all);
  }

  get(alias: string): string | undefined {
    const enc = this.read()[alias];
    if (enc === undefined) return undefined;
    if (!this.opts.safeStorage.isEncryptionAvailable()) throw new Error('The Keychain is not available, so the stored password cannot be read.');
    return this.opts.safeStorage.decryptString(Buffer.from(enc, 'base64'));
  }

  delete(alias: string): void {
    const all = this.read();
    if (alias in all) {
      delete all[alias];
      this.write(all);
    }
  }

  aliases(): string[] {
    return Object.keys(this.read());
  }

  /** Moves a secret to a new key without decrypting it. False when `from` is not stored. */
  rename(from: string, to: string): boolean {
    const all = this.read();
    if (!(from in all)) return false;
    all[to] = all[from];
    delete all[from];
    this.write(all);
    return true;
  }
}

/**
 * The Keychain key of a Postgres password: the account and server it belongs to. Null for SQLite (no password) and
 * for a string that is not a connection. Host is case-insensitive; user and database are kept as typed.
 */
export function dbSecretKey(connection: string): string | null {
  let p: ParsedConnection;
  try {
    p = parseConnection(connection);
  } catch {
    return null;
  }
  if (p.kind !== 'postgres') return null;
  return `db:${encodeURIComponent(p.user)}@${p.host.toLowerCase()}:${p.port}/${encodeURIComponent(p.database)}`;
}

/** Saves the password for this connection's account and server. */
export function setDbPassword(store: Pick<SecretStore, 'set'>, connection: string, password: string): void {
  assertNoPassword(connection);
  const key = dbSecretKey(connection);
  if (!key) throw new Error('Only a Postgres connection has a password to save.');
  store.set(key, password);
}

/** Old keys LabFlow wrote or reads under other rules. */
const KNOWN_PREFIXES = ['db:', 'bridge:', 'db-legacy:'];

/**
 * Passwords saved under a bare alias name (the old rule) are moved to `db-legacy:<alias>`, where nothing
 * resolves them. Nothing recorded which server such a password was for, so binding it to whatever a project now says
 * would repeat the hole; the user saves it again for its server. Returns the moved aliases.
 */
export function migrateDbSecrets(store: Pick<SecretStore, 'aliases' | 'rename'>): string[] {
  const moved: string[] = [];
  for (const k of store.aliases()) {
    if (KNOWN_PREFIXES.some((p) => k.startsWith(p))) continue;
    if (store.rename(k, `db-legacy:${k}`)) moved.push(k);
  }
  return moved;
}

/**
 * Turns what a db.open node was given (an alias or a connection string) into a connection the driver can use.
 * A connection string with a password in it is refused: the password belongs in the Keychain.
 * Runs where the Keychain is available (main); the engine receives the result for the current run only.
 */
export function resolveConnection(nameOrConnection: string, aliases: DbAlias[], store?: Pick<SecretStore, 'get'>): string {
  const text = nameOrConnection.trim();
  if (!text) throw new Error('Give a connection string or a project alias.');
  const hit = aliases.find((a) => a.alias === text);
  if (hit) {
    assertNoPassword(hit.connection);
    const key = dbSecretKey(hit.connection);
    const pw = key ? store?.get(key) : undefined;
    return pw ? withPassword(hit.connection, pw) : hit.connection;
  }
  if (/^(sqlite:|postgres(ql)?:\/\/)/i.test(text)) {
    assertNoPassword(text);
    return text;
  }
  throw new Error(`There is no project alias named "${text}". Add it to the project, or use a sqlite: or postgres:// connection.`);
}
