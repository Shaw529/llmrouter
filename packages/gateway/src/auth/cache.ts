import { createClient } from 'redis';
import { prisma, getLogger, loadConfig, registerKeyCache, Prisma } from '@llmrouter/shared';
import type { ApiKey, User } from '@llmrouter/shared';

const logger = getLogger();

export interface KeyMeta {
  key: ApiKey;
  user: User;
}

export interface KeyCache {
  get(keyHash: string): Promise<KeyMeta | null>;
  set(keyHash: string, meta: KeyMeta): Promise<void>;
  del(keyHash: string): Promise<void>;
}

class MemoryKeyCache implements KeyCache {
  private store = new Map<string, { meta: KeyMeta; expiresAt: number }>();

  constructor(private ttlMs: number) {}

  async get(keyHash: string): Promise<KeyMeta | null> {
    const entry = this.store.get(keyHash);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(keyHash);
      return null;
    }
    return entry.meta;
  }

  async set(keyHash: string, meta: KeyMeta): Promise<void> {
    this.store.set(keyHash, { meta, expiresAt: Date.now() + this.ttlMs });
  }

  async del(keyHash: string): Promise<void> {
    this.store.delete(keyHash);
  }
}

class RedisKeyCache implements KeyCache {
  constructor(private ttlSec: number) {}

  async get(keyHash: string): Promise<KeyMeta | null> {
    const raw = await redisClient().get(`key:${keyHash}`);
    if (!raw) return null;
    try {
      const meta = JSON.parse(raw) as KeyMeta;
      // JSON 反序列化会把 Prisma.Decimal 变成 string，需还原，否则 preCheckBalance 的 lessThan 会报错。
      if (meta.user) meta.user.balance = new Prisma.Decimal(meta.user.balance as any);
      return meta;
    } catch {
      return null;
    }
  }

  async set(keyHash: string, meta: KeyMeta): Promise<void> {
    await redisClient().set(`key:${keyHash}`, JSON.stringify(meta), { EX: this.ttlSec });
  }

  async del(keyHash: string): Promise<void> {
    await redisClient().del(`key:${keyHash}`);
  }
}

let client: ReturnType<typeof createClient> | null = null;
function redisClient() {
  if (!client) {
    client = createClient({ url: loadConfig().redisUrl });
    client.on('error', (e) => logger.error({ err: e }, 'redis error'));
    client.connect().catch((e) => logger.warn({ err: e }, 'redis connect failed'));
  }
  return client;
}

export function createKeyCache(): KeyCache {
  const config = loadConfig();
  const cache = config.redisUrl ? new RedisKeyCache(config.keyCacheTtlSec) : new MemoryKeyCache(config.keyCacheTtlSec * 1000);
  registerKeyCache(cache);
  return cache;
}

export async function loadKeyFromDb(keyHash: string): Promise<KeyMeta | null> {
  const key = await prisma.apiKey.findUnique({
    where: { keyHash },
    include: { user: true },
  });
  if (!key || !key.user) return null;
  return { key, user: key.user };
}

