import { assertProject10Database } from '../db/identity-guard';
import { runMigrations } from '../db/migrate';
import { pool } from '../db/pool';

/**
 * Recreates the test database schema before the suite and applies migrations.
 * Runs against TEST_DATABASE_URL only (enforced by config.ts).
 */
export default async function globalSetup(): Promise<void> {
  const client = await pool.connect();
  try {
    await assertProject10Database(client, 'test');
    await client.query('DROP SCHEMA public CASCADE');
    await client.query('CREATE SCHEMA public');
  } finally {
    client.release();
  }
  await runMigrations();
  await pool.end();
}
