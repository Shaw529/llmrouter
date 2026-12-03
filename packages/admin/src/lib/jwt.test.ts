import { describe, it, expect, beforeAll } from 'vitest';

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'test-secret-for-unit-tests';
});

import { signToken, verifyToken, jwtSecret, assertJwtSecret } from './jwt';

describe('jwt', () => {
  it('从配置读取密钥（不再依赖 import 时序）', () => {
    expect(jwtSecret()).toBe('test-secret-for-unit-tests');
    expect(() => assertJwtSecret()).not.toThrow();
  });

  it('签发并校验 token', () => {
    const token = signToken({ sub: 'user-1', username: 'alice', role: 'admin' });
    expect(verifyToken(token)).toMatchObject({ sub: 'user-1', role: 'admin' });
  });

  it('非法 token 返回 null', () => {
    expect(verifyToken('not-a-jwt')).toBeNull();
  });
});
