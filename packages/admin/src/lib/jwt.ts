import jwt from 'jsonwebtoken';
import { loadConfig } from '@llmrouter/shared';

const TTL = '7d';
const DEFAULT_SECRET = 'dev-insecure-jwt-secret-change-me';

export interface AuthToken {
  sub: string;
  username: string;
  role: string;
}

/**
 * 密钥在调用时从配置读取（而不是 import 时读 process.env），
 * 否则 .env 里的 JWT_SECRET 会在 loadConfig() 注入之前被错过。
 */
export function jwtSecret(): string {
  const secret = loadConfig().jwtSecret || process.env.JWT_SECRET || '';
  if (!secret || secret === DEFAULT_SECRET) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET must be set to a secure value in production');
    }
    return DEFAULT_SECRET;
  }
  return secret;
}

/** 启动时调用：生产环境缺少安全密钥立即失败，不要带病上线。 */
export function assertJwtSecret(): void {
  jwtSecret();
}

export function signToken(payload: AuthToken): string {
  return jwt.sign(payload, jwtSecret(), { expiresIn: TTL });
}

export function verifyToken(token: string): AuthToken | null {
  // 配置错误要在认证链路上显式暴露，不能被下面的 catch 吞掉。
  const secret = jwtSecret();
  try {
    return jwt.verify(token, secret) as AuthToken;
  } catch {
    return null;
  }
}
