import type { RateLimiter } from './types';
import { MemoryRateLimiter } from './memory';
import { RedisRateLimiter } from './redis';
import { loadConfig } from '@llmrouter/shared';

let _limiter: RateLimiter | null = null;

export function getRateLimiter(): RateLimiter {
  if (!_limiter) {
    _limiter = loadConfig().redisUrl ? new RedisRateLimiter() : new MemoryRateLimiter();
  }
  return _limiter;
}

export * from './types';
