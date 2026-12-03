import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma, errors } from '@llmrouter/shared';
import { createCaptcha, verifyCaptcha } from '../lib/captcha';
import { verifyPassword } from '../lib/password';
import { signToken } from '../lib/jwt';

/** 登录接口按 IP 做简单滑动窗口限流，缓解暴力破解。 */
interface Attempt {
  count: number;
  resetAt: number;
}
const loginAttempts = new Map<string, Attempt>();
const LOGIN_WINDOW_MS = 60_000;
const LOGIN_MAX_ATTEMPTS = 10;
let cleanupTimer: NodeJS.Timeout | undefined;

function allowLogin(ip: string): boolean {
  const now = Date.now();
  let a = loginAttempts.get(ip);
  if (!a || now >= a.resetAt) {
    a = { count: 0, resetAt: now + LOGIN_WINDOW_MS };
    loginAttempts.set(ip, a);
    if (!cleanupTimer) {
      cleanupTimer = setInterval(() => {
        const t = Date.now();
        for (const [key, value] of loginAttempts) {
          if (value.resetAt < t) loginAttempts.delete(key);
        }
      }, LOGIN_WINDOW_MS);
      cleanupTimer.unref();
    }
  }
  if (a.count >= LOGIN_MAX_ATTEMPTS) return false;
  a.count++;
  return true;
}

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/auth/captcha', async (_req) => {
    const c = await createCaptcha();
    if (process.env.DEBUG_CAPTCHA === '1') return c;
    const { text, ...rest } = c;
    return rest;
  });

  app.post('/auth/login', async (req, reply) => {
    const ip = String(req.ip ?? req.headers['x-forwarded-for'] ?? 'unknown');
    if (!allowLogin(ip)) {
      reply.header('Retry-After', '60');
      throw errors.rateLimitExceeded('Too many login attempts');
    }

    const schema = z.object({
      username: z.string().min(1),
      password: z.string().min(1),
      captchaId: z.string().min(1),
      captcha: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) throw errors.invalidRequest('invalid body', 'body');
    const { username, password, captchaId, captcha } = parsed.data;

    if (!(await verifyCaptcha(captchaId, captcha))) {
      throw errors.invalidRequest('验证码错误或已过期', 'captcha');
    }

    const user = await prisma.user.findUnique({ where: { username } });
    if (!user || !user.passwordHash || user.status === 'DISABLED') {
      throw errors.invalidApiKey('用户名或密码错误');
    }
    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok) throw errors.invalidApiKey('用户名或密码错误');

    const token = signToken({
      sub: user.id,
      username: user.username ?? user.name,
      role: user.role,
    });
    reply.send({
      token,
      user: {
        id: user.id,
        name: user.name,
        username: user.username,
        role: user.role,
        status: user.status,
      },
    });
  });
}
