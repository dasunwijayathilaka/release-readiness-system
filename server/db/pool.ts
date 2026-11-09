import { Pool, types, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { config } from '../config';

// bigint (COUNT) is returned as a JavaScript number.
types.setTypeParser(20, (value: string) => parseInt(value, 10));
// date columns are returned as plain 'YYYY-MM-DD', matching the wire format the
// API validates and the client renders. The default parser turns them into
// full ISO Date objects ('2025-01-01T00:00:00.000Z'), which silently breaks
// any lexicographic date comparison (e.g. the 30-day claim window).
types.setTypeParser(1082, (value: string) => value);

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: config.isTest ? 6 : 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  application_name: 'release-readiness'
});

pool.on('error', (err) => {
  console.error('[db] idle client error:', err.message);
});

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return pool.query<T>(text, params as never);
}

/** Runs `fn` inside a transaction; commits on success, rolls back on error. */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* connection already broken */
    }
    throw error;
  } finally {
    client.release();
  }
}
