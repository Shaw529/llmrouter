import { describe, it, expect } from 'vitest';
import { canAccess, matchesScope } from './permission';

describe('canAccess', () => {
  it('空 scope 表示不限制', () => {
    expect(canAccess(null, 'gpt-4')).toBe(true);
    expect(canAccess([], 'gpt-4')).toBe(true);
  });

  it('支持 * 与前缀通配', () => {
    expect(canAccess(['*'], 'gpt-4')).toBe(true);
    expect(canAccess(['gpt-*'], 'gpt-4o')).toBe(true);
    expect(canAccess(['gpt-*'], 'claude-3')).toBe(false);
  });

  it('支持精确匹配', () => {
    expect(canAccess(['gpt-4'], 'gpt-4')).toBe(true);
    expect(canAccess(['gpt-4'], 'gpt-4o')).toBe(false);
  });
});

describe('matchesScope', () => {
  it('与 canAccess 的单条规则一致', () => {
    expect(matchesScope('gpt-4o', 'gpt-*')).toBe(true);
    expect(matchesScope('gpt-4o', '*')).toBe(true);
    expect(matchesScope('gpt-4o', 'gpt-4')).toBe(false);
  });
});
