import { z } from 'zod';
import { parseEnv } from './env';

const ConfigSchema = z.object({
  databaseUrl: z.string().min(1),
  redisUrl: z.string().default(''),
  host: z.string().default('0.0.0.0'),
  port: z.number().int().positive().default(8080),
  adminPort: z.number().int().positive().default(8081),
  logLevel: z.string().default('info'),
  features: z
    .array(z.enum(['gateway', 'admin']))
    .default(['gateway', 'admin']),
  preCheckBalance: z.boolean().default(false),
  backendApiKey: z.string().default(''),
  healthIntervalSec: z.number().int().positive().default(10),
  healthTimeoutMs: z.number().int().positive().default(3000),
  healthFailures: z.number().int().positive().default(3),
  healthSuccesses: z.number().int().positive().default(2),
  keyCacheTtlSec: z.number().int().positive().default(60),
  maxRetries: z.number().int().min(0).default(2),
  adminApiKey: z.string().default(''),
  allowOverdraft: z.boolean().default(false),
  jwtSecret: z.string().default(''),
});

export type Config = z.infer<typeof ConfigSchema>;

let _config: Config | null = null;

export function loadConfig(): Config {
  if (_config) return _config;
  const env = parseEnv();
  // 把 .env 中的值注入 process.env，供 Prisma 等读取
  for (const [k, v] of Object.entries(env)) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
  const cfg = ConfigSchema.parse({
    databaseUrl: env.DATABASE_URL ?? '',
    redisUrl: env.REDIS_URL ?? '',
    host: env.HOST ?? '0.0.0.0',
    port: env.PORT ? Number(env.PORT) : 8080,
    adminPort: env.ADMIN_PORT ? Number(env.ADMIN_PORT) : 8081,
    logLevel: env.LOG_LEVEL ?? 'info',
    features: (env.FEATURES ?? 'gateway,admin')
      .split(',')
      .map((s: string) => s.trim())
      .filter(Boolean) as Config['features'],
    preCheckBalance: (env.PRE_CHECK_BALANCE ?? 'false') === 'true',
    backendApiKey: env.BACKEND_API_KEY ?? '',
    healthIntervalSec: env.HEALTH_INTERVAL_SEC ? Number(env.HEALTH_INTERVAL_SEC) : 10,
    healthTimeoutMs: env.HEALTH_TIMEOUT_MS ? Number(env.HEALTH_TIMEOUT_MS) : 3000,
    healthFailures: env.HEALTH_FAILURES ? Number(env.HEALTH_FAILURES) : 3,
    healthSuccesses: env.HEALTH_SUCCESSES ? Number(env.HEALTH_SUCCESSES) : 2,
    keyCacheTtlSec: env.KEY_CACHE_TTL_SEC ? Number(env.KEY_CACHE_TTL_SEC) : 60,
    maxRetries: env.MAX_RETRIES ? Number(env.MAX_RETRIES) : 2,
    adminApiKey: env.ADMIN_API_KEY ?? '',
    allowOverdraft: (env.ALLOW_OVERDRAFT ?? 'false') === 'true',
    jwtSecret: env.JWT_SECRET ?? '',
  });
  _config = cfg;
  return cfg;
}
