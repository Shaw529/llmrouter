export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSec: number;
}

export interface TokenReservation extends RateLimitDecision {
  /** 本次原子预留的 token 数；被拒绝时为 0 */
  reserved: number;
}

export interface RateLimiter {
  checkRequest(scope: string, limit: number, windowSec: number): Promise<RateLimitDecision>;
  /** 只读检查，保留兼容；新代码应使用 reserveTokens 避免竞态。 */
  checkTokens(scope: string, limit: number): Promise<RateLimitDecision>;
  /** 原子预留令牌：INCRBY + 超限回滚，避免“先查后加”并发竞态。 */
  reserveTokens(
    scope: string,
    amount: number,
    limit: number,
    windowSec: number,
  ): Promise<TokenReservation>;
  /** 请求结束后按实际用量校正：INCRBY(tokens - reserved)。 */
  recordTokens(
    scope: string,
    tokens: number,
    windowSec: number,
    reserved?: number,
  ): Promise<void>;
  acquireConcurrency(scope: string, limit: number): Promise<boolean>;
  releaseConcurrency(scope: string): Promise<void>;
}
