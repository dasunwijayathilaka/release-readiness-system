import type { PoolClient } from 'pg';

export async function assertProject10Database(
  client: PoolClient,
  mode: 'development' | 'test'
): Promise<void> {
  const expected = mode === 'test'
    ? ['release_readiness_p10_test','release_readiness_p10_test']
    : ['release_readiness_p10','release_readiness_p10_app'];

  const result = await client.query<{
    db: string;
    role: string;
    host: string | null;
    port: number | null;
  }>(
    'SELECT current_database() AS db, current_user AS role, ' +
    'host(inet_server_addr()) AS host, inet_server_port() AS port'
  );

  const row = result.rows[0];

  if (
    !row ||
    row.db !== expected[0] ||
    row.role !== expected[1] ||
    row.host !== '127.0.0.1' ||
    Number(row.port) !== 5432
  ) {
    throw new Error(
      'Project 10 database identity mismatch. Operation blocked.'
    );
  }
}
