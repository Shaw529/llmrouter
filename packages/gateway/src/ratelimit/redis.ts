import type { RateLimiter, RateLimitDecision, TokenReservation } from './types';
import type { RedisClientType } from 'redis';
import { createClient } from 'redis';
import { getLogger, loadConfig } from '@llmrouter/shared';

const logger = getLogger();

const INCR_EXPIRE_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[2])
end
if tonumber(ARGV[1]) > 0 and current > tonumber(ARGV[1]) then
  return 0
end
return 1
`;

const GET_TTL_LUA = `
local current = redis.call('GET', KEYS[1])
if not current then
  return {0, 0}
end
local ttl = redis.call('TTL', KEYS[1])
return {current, ttl}
`;

/** 原子预留令牌：超限则回滚本次增量，杜绝并发“先查后加”竞态。 */
const RESERVE_TOKENS_LUA = `
local current = redis.call('INCRBY', KEYS[1], ARGV[1])
if current == tonumber(ARGV[1]) then
  redis.call('EXPIRE', KEYS[1], ARGV[2])
end
local limit = tonumber(ARGV[3])
if limit > 0 and current > limit then
  redis.call('INCRBY', KEYS[1], -tonumber(ARGV[1]))
  return {0, redis.call('TTL', KEYS[1])}
end
return {1, 0}
`;

/** 结算时按实际用量校正（可为负），并保证 key 始终有过期时间。 */
const ADJUST_TOKENS_LUA = `
local current = redis.call('INCRBY', KEYS[1], ARGV[1])
if current < 0 then
  redis.call('SET', KEYS[1], 0)
  current = 0
end
if redis.call('TTL', KEYS[1]) < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[2])
end
return current
`;

/** Redis 并发信号量；带 1 小时兜底过期，防止异常退出导致槽位永久泄漏。 */
const ACQUIRE_CONCURRENCY_LUA = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
if current >= tonumber(ARGV[1]) then
  return 0
end
redis.call('INCR', KEYS[1])
redis.call('EXPIRE', KEYS[1], ARGV[2])
return 1
`;

const RELEASE_CONCURRENCY_LUA = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
if current <= 1 then
  redis.call('DEL', KEYS[1])
else
  redis.call('DECR', KEYS[1])
end
return 1
`;

export class RedisRateLimiter implements RateLimiter {
  private client: RedisClientType;

  constructor() {
    this.client = createClient({ url: loadConfig().redisUrl }) as RedisClientType;
    this.client.on('error', (e) => logger.error({ err: e }, 'redis limiter error'));
    this.client.connect().catch((e) => logger.warn({ err: e }, 'redis limiter connect failed'));
  }

  async checkRequest(scope: string, limit: number, windowSec: number): Promise<RateLimitDecision> {
    if (!Number.isFinite(limit) || limit <= 0) return { allowed: true, retryAfterSec: 0 };
    try {
      const res = (await this.client.eval(INCR_EXPIRE_LUA, {
        keys: [`rl:req:${scope}:${windowSec}`],
        arguments: [String(limit), String(windowSec)],
      })) as number;
      if (res === 0) {
        const ttl = await this.client.ttl(`rl:req:${scope}:${windowSec}`);
        return { allowed: false, retryAfterSec: Math.max(1, ttl) };
      }
      return { allowed: true, retryAfterSec: 0 };
    } catch (e) {
      logger.warn({ err: e }, 'redis rate limit check failed, allow');
      return { allowed: true, retryAfterSec: 0 };
    }
  }

  async checkTokens(scope: string, limit: number): Promise<RateLimitDecision> {
    if (!Number.isFinite(limit) || limit <= 0) return { allowed: true, retryAfterSec: 0 };
    try {
      const [cur, ttl] = (await this.client.eval(GET_TTL_LUA, {
        keys: [`rl:tok:${scope}:60`],
        arguments: [],
      })) as [number, number];
      if (Number(cur) >= limit) {
        return { allowed: false, retryAfterSec: Math.max(1, Number(ttl)) };
      }
      return { allowed: true, retryAfterSec: 0 };
    } catch (e) {
      logger.warn({ err: e }, 'redis token check failed, allow');
      return { allowed: true, retryAfterSec: 0 };
    }
  }

  async reserveTokens(
    scope: string,
    amount: number,
    limit: number,
    windowSec: number,
  ): Promise<TokenReservation> {
    if (!Number.isFinite(limit) || limit <= 0) {
      return { allowed: true, retryAfterSec: 0, reserved: 0 };
    }
    const amt = Math.max(0, Math.floor(amount));
    try {
      const res = (await this.client.eval(RESERVE_TOKENS_LUA, {
        keys: [`rl:tok:${scope}:${windowSec}`],
        arguments: [String(amt), String(windowSec), String(limit)],
      })) as [number, number];
      if (Number(res[0]) === 0) {
        return { allowed: false, retryAfterSec: Math.max(1, Number(res[1])), reserved: 0 };
      }
      return { allowed: true, retryAfterSec: 0, reserved: amt };
    } catch (e) {
      logger.warn({ err: e }, 'redis reserve tokens failed, allow');
      return { allowed: true, retryAfterSec: 0, reserved: 0 };
    }
  }

  async recordTokens(
    scope: string,
    tokens: number,
    windowSec: number,
    reserved = 0,
  ): Promise<void> {
    const delta = tokens - reserved;
    if (delta === 0) return;
    try {
      await this.client.eval(ADJUST_TOKENS_LUA, {
        keys: [`rl:tok:${scope}:${windowSec}`],
        arguments: [String(delta), String(windowSec)],
      });
    } catch (e) {
      logger.warn({ err: e }, 'redis record tokens failed');
    }
  }

  async acquireConcurrency(scope: string, limit: number): Promise<boolean> {
    if (!Number.isFinite(limit) || limit <= 0) return true;
    try {
      const res = (await this.client.eval(ACQUIRE_CONCURRENCY_LUA, {
        keys: [`rl:conc:${scope}`],
        arguments: [String(limit), '3600'],
      })) as number;
      return Number(res) === 1;
    } catch (e) {
      logger.warn({ err: e }, 'redis concurrency acquire failed, allow');
      return true;
    }
  }

  async releaseConcurrency(scope: string): Promise<void> {
    try {
      await this.client.eval(RELEASE_CONCURRENCY_LUA, {
        keys: [`rl:conc:${scope}`],
        arguments: [],
      });
    } catch (e) {
      logger.warn({ err: e }, 'redis concurrency release failed');
    }
  }
}
