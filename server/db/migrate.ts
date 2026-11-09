import { config } from '../config';
import { assertProject10Database } from './identity-guard';
import fs from 'node:fs';
import path from 'node:path';
import { pool } from './pool';

const LOCK_KEY = 2026101201;

export async function runMigrations(db = pool): Promise<string[]> {
  const client = await db.connect();
  const applied: string[] = [];
  try {
    await assertProject10Database(client, config.isTest ? 'test' : 'development');
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         filename text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`
    );
    const dir = path.resolve(__dirname, '../../migrations');
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      const done = await client.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [file]);
      if ((done.rowCount ?? 0) > 0) continue;
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}

if (require.main === module) {
  runMigrations()
    .then((files) => {
      console.log(files.length ? `Applied migrations: ${files.join(', ')}` : 'Database schema is up to date');
      return pool.end();
    })
    .catch((error) => {
      console.error('Migration failed:', error instanceof Error ? error.message : error);
      process.exitCode = 1;
      return pool.end();
    });
}
