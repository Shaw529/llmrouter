import type { RateLimiter, RateLimitDecision, TokenReservation } from './types';

interface Counter {
  count: number;
  resetAt: number;
}

export class MemoryRateLimiter implements RateLimiter {
  private requestCounters = new Map<string, Counter>();
  private tokenCounters = new Map<string, Counter>();
  private inFlight = new Map<string, number>();

  async checkRequest(scope: string, limit: number, windowSec: number): Promise<RateLimitDecision> {
    if (!Number.isFinite(limit) || limit <= 0) return { allowed: true, retryAfterSec: 0 };
    const now = Date.now();
    const key = `req:${scope}:${windowSec}`;
    let c = this.requestCounters.get(key);
    if (!c || now >= c.resetAt) {
      c = { count: 0, resetAt: now + windowSec * 1000 };
      this.requestCounters.set(key, c);
    }
    if (c.count >= limit) {
      return { allowed: false, retryAfterSec: Math.ceil((c.resetAt - now) / 1000) };
    }
    c.count++;
    return { allowed: true, retryAfterSec: 0 };
  }

  async checkTokens(scope: string, limit: number): Promise<RateLimitDecision> {
    if (!Number.isFinite(limit) || limit <= 0) return { allowed: true, retryAfterSec: 0 };
    const c = this.tokenCounters.get(`tok:${scope}:60`);
    if (!c || Date.now() >= c.resetAt) return { allowed: true, retryAfterSec: 0 };
    if (c.count >= limit) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((c.resetAt - Date.now()) / 1000)) };
    }
    return { allowed: true, retryAfterSec: 0 };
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
    const now = Date.now();
    const key = `tok:${scope}:${windowSec}`;
    let c = this.tokenCounters.get(key);
    if (!c || now >= c.resetAt) {
      c = { count: 0, resetAt: now + windowSec * 1000 };
      this.tokenCounters.set(key, c);
    }
    if (c.count + amt > limit) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((c.resetAt - now) / 1000)),
        reserved: 0,
      };
    }
    c.count += amt;
    return { allowed: true, retryAfterSec: 0, reserved: amt };
  }

  async recordTokens(
    scope: string,
    tokens: number,
    windowSec: number,
    reserved = 0,
  ): Promise<void> {
    const delta = tokens - reserved;
    if (delta === 0) return;
    const now = Date.now();
    const key = `tok:${scope}:${windowSec}`;
    let c = this.tokenCounters.get(key);
    if (!c || now >= c.resetAt) {
      c = { count: 0, resetAt: now + windowSec * 1000 };
      this.tokenCounters.set(key, c);
    }
    c.count = Math.max(0, c.count + delta);
  }

  async acquireConcurrency(scope: string, limit: number): Promise<boolean> {
    if (!Number.isFinite(limit) || limit <= 0) return true;
    const cur = this.inFlight.get(scope) ?? 0;
    if (cur >= limit) return false;
    this.inFlight.set(scope, cur + 1);
    return true;
  }

  async releaseConcurrency(scope: string): Promise<void> {
    const cur = this.inFlight.get(scope) ?? 0;
    if (cur > 0) this.inFlight.set(scope, cur - 1);
  }
}
