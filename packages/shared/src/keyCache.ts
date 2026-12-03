import { createClient } from 'redis';
import { loadConfig } from './config';

const instances = new Set<{ del(keyHash: string): Promise<void> }>();

export function registerKeyCache(instance: { del(keyHash: string): Promise<void> }): void {
  instances.add(instance);
}

let redis: ReturnType<typeof createClient> | null = null;
function redisClient() {
  const url = loadConfig().redisUrl;
  if (!url) return null;
  if (!redis) {
    redis = createClient({ url });
    redis.on('error', () => {});
    redis.connect().catch(() => {});
  }
  return redis;
}

export async function invalidateKeyCache(keyHash: string): Promise<void> {
  await Promise.allSettled([...instances].map((i) => i.del(keyHash)));
  // 跨进程失效：admin 与 gateway 是独立进程。若配置了 Redis，删除共享缓存键，
  // gateway 的 RedisKeyCache 下次读取会 miss 并回源数据库；内存模式无法跨进程，靠 TTL 兜底。
  const client = redisClient();
  if (client) {
    try {
      await client.del(`key:${keyHash}`);
    } catch {
      /* best-effort */
    }
  }
}
