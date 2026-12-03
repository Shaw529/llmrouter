import { describe, it, expect, vi } from 'vitest';

// calcCost 是纯函数，避免测试时真正初始化 PrismaClient。
vi.mock('./prisma', () => ({ prisma: {} }));

import { Prisma } from '@prisma/client';
import { calcCost } from './billing';

const dec = (v: string | number) => new Prisma.Decimal(v);

describe('calcCost', () => {
  it('按 input/output 单价（每千 token）+ 固定请求费计算', () => {
    const cost = calcCost(1000, 500, {
      pricingInput: dec('0.01'),
      pricingOutput: dec('0.02'),
      pricingRequest: dec('0.5'),
    });
    expect(cost.toString()).toBe('0.52');
  });

  it('零 token 时仍计入固定请求费', () => {
    const cost = calcCost(0, 0, {
      pricingInput: dec('1'),
      pricingOutput: dec('1'),
      pricingRequest: dec('0.25'),
    });
    expect(cost.toString()).toBe('0.25');
  });
});
