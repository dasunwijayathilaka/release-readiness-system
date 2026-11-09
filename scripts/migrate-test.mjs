import { spawnSync } from 'node:child_process';

const result = spawnSync(
  process.execPath,
  ['--import','tsx','server/db/migrate.ts'],
  {
    stdio: 'inherit',
    shell: false,
    env: {...process.env, NODE_ENV:'test',USE_TEST_DB:'1'}
  }
);

if(result.error) console.error('Migration process failed.');
process.exit(result.status ?? 1);
