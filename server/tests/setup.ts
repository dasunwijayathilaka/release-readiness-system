// Vitest runs with NODE_ENV/VITEST=test, so config.ts selects TEST_DATABASE_URL
// and applies test-friendly rate limits. Nothing else to configure.
process.env.NODE_ENV = 'test';
