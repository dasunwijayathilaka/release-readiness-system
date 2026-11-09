import { z } from 'zod';

/** Load local .env only when required variables are not already provided. */
function loadEnvFiles(): void {
  if (process.env.DATABASE_URL && process.env.SESSION_SECRET) return;
  for (const file of ['.env', '.env.local']) {
    try {
      process.loadEnvFile(file);
    } catch {
      /* file not present - environment must already carry configuration */
    }
  }
}
loadEnvFiles();

const isTestEnv =
  process.env.NODE_ENV === 'test' ||
  process.env.VITEST === 'true' ||
  process.env.USE_TEST_DB === '1';

const schema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  TEST_DATABASE_URL: z.string().min(1, 'TEST_DATABASE_URL is required'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3010),
  APP_ORIGIN: z.string().url().default('http://localhost:3010'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  COOKIE_SECURE: z.enum(['true', 'false']).optional()
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:');
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.') || '(root)'}: ${issue.message}`);
  }
  process.exit(1);
}
const env = parsed.data;

export const config = {
  nodeEnv: env.NODE_ENV,
  isTest: isTestEnv,
  isProd: env.NODE_ENV === 'production',
  port: env.PORT,
  appOrigin: env.APP_ORIGIN,
  sessionSecret: env.SESSION_SECRET,
  databaseUrl: isTestEnv ? env.TEST_DATABASE_URL : env.DATABASE_URL,
  // Secure cookies default on in production; COOKIE_SECURE=false allows local HTTP verification.
  cookieSecure: env.COOKIE_SECURE !== undefined ? env.COOKIE_SECURE === 'true' : env.NODE_ENV === 'production',
  sessionTtlHours: 7 * 24,
  rateLimitAuth: Number(process.env.RATE_LIMIT_AUTH ?? (isTestEnv ? 10000 : 10)),
  rateLimitApi: Number(process.env.RATE_LIMIT_API ?? (isTestEnv ? 1000000 : 600)),
  /** Cookie name - distinct per application. */
  cookieName: 'release10_sid'
} as const;
