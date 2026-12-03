import { describe, it, expect } from 'vitest';
import { MemoryRateLimiter } from './memory';

describe('MemoryRateLimiter', () => {
  it('QPS 限流按窗口计数', async () => {
    const rl = new MemoryRateLimiter();
    expect((await rl.checkRequest('key', 2, 1)).allowed).toBe(true);
    expect((await rl.checkRequest('key', 2, 1)).allowed).toBe(true);
    const third = await rl.checkRequest('key', 2, 1);
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSec).toBeGreaterThanOrEqual(1);
  });

  it('reserveTokens 原子预留，超限拒绝并回滚', async () => {
    const rl = new MemoryRateLimiter();
    expect(await rl.reserveTokens('key', 30, 100, 60)).toMatchObject({ allowed: true, reserved: 30 });
    expect((await rl.reserveTokens('key', 50, 100, 60)).reserved).toBe(50);
    const denied = await rl.reserveTokens('key', 30, 100, 60);
    expect(denied.allowed).toBe(false);
    expect(denied.reserved).toBe(0);
  });

  it('recordTokens 用实际用量校正预留值', async () => {
    const rl = new MemoryRateLimiter();
    await rl.reserveTokens('key', 100, 100, 60);
    expect((await rl.reserveTokens('key', 1, 100, 60)).allowed).toBe(false);
    // 实际只用了 10 个 token，预留 100 -> 校正后剩 90，可再预留 10
    await rl.recordTokens('key', 10, 60, 100);
    expect((await rl.reserveTokens('key', 10, 100, 60)).allowed).toBe(true);
  });

  it('并发槽 acquire/release', async () => {
    const rl = new MemoryRateLimiter();
    expect(await rl.acquireConcurrency('key', 1)).toBe(true);
    expect(await rl.acquireConcurrency('key', 1)).toBe(false);
    await rl.releaseConcurrency('key');
    expect(await rl.acquireConcurrency('key', 1)).toBe(true);
  });
});
