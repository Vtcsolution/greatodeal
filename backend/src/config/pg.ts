import { Pool } from 'pg';

/**
 * PostgreSQL connection for all of the site's data. The address comes from the
 * DATABASE_URL setting on the server (a PostgreSQL running on our own VPS),
 * for example: postgres://greatodeal:PASSWORD@127.0.0.1:5432/greatodeal
 */

export interface Db {
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number }>;
  /** Runs several statements, separated by semicolons, as one all-or-nothing batch. No parameters. */
  exec(sql: string): Promise<void>;
}

let pool: Pool | null = null;
let testDb: Db | null = null;

export const pgConfigured = (): boolean => !!testDb || !!process.env.DATABASE_URL;

export function db(): Db {
  if (testDb) return testDb;
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set on the server.');
  if (!pool) {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 8, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 });
    // An idle connection that drops must not take the server down.
    pool.on('error', (err) => console.error('PostgreSQL connection error:', err.message));
  }
  const live = pool;
  return {
    async query(text, params) {
      const result = await live.query(text, params as any[]);
      return { rows: result.rows, rowCount: result.rowCount ?? 0 };
    },
    async exec(sql) {
      // Sent as one message, PostgreSQL runs the statements in a single transaction.
      await live.query(sql);
    },
  };
}

/** Closes the connections, so a one-off script can end. */
export async function closePg(): Promise<void> {
  const open = pool;
  pool = null;
  if (open) await open.end();
}

/** Tests put an in-process PostgreSQL here. */
export function useDbForTests(replacement: Db | null): void {
  testDb = replacement;
}

/** Dates are passed as ISO text and cast in the query, so every driver reads them the same way. */
export const iso = (date: Date | null | undefined): string | null => (date ? date.toISOString() : null);
