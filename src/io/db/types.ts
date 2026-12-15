// What the db nodes need from a database driver. sqlite.ts and postgres.ts implement it.
export type DbValue = string | number | bigint | boolean | null | Uint8Array;

export interface DbConnection {
  readonly dialect: 'sqlite' | 'postgres';
  /** Runs a statement that returns no rows. `changes` is the number of rows affected. */
  exec(sql: string, params: DbValue[]): Promise<{ changes: number }>;
  query(sql: string, params: DbValue[]): Promise<{ columns: string[]; rows: unknown[][] }>;
  begin(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  /** Closes the connection. Anything still in a transaction is rolled back. */
  close(): Promise<void>;
  readonly inTransaction: boolean;
}

/** A placeholder for parameter number n (1-based) in this dialect. */
export const placeholder = (dialect: DbConnection['dialect'], n: number): string => (dialect === 'sqlite' ? '?' : `$${n}`);
