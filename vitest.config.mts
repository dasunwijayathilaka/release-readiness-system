import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['server/**/*.test.ts'],
    fileParallelism: false,
    maxWorkers: 1,
    pool: 'forks',
    globalSetup: ['server/tests/global-setup.ts'],
    setupFiles: ['server/tests/setup.ts'],
    testTimeout: 20000,
    hookTimeout: 30000
  }
});
