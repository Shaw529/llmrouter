import type { FastifyReply, FastifyRequest } from 'fastify';
import { prisma, errors } from '@llmrouter/shared';
import { createHash } from 'node:crypto';
import { verifyToken } from '../lib/jwt';

function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

declare module 'fastify' {
  interface FastifyRequest {
    admin?: { userId: string; keyId: string };
  }
}

export async function adminAuth(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const path = `${req.routeOptions?.url ?? ''} ${req.url ?? ''}`;
  if (path.includes('auth/captcha') || path.includes('auth/login')) return;

  const auth = req.headers['authorization'] ?? '';
  if (!auth.startsWith('Bearer ')) throw errors.invalidApiKey();
  const token = auth.slice(7).trim();

  const payload = verifyToken(token);
  if (payload && payload.sub) {
    // JWT 有效仍要检查账号实时状态与角色，避免停用/降权后旧 token 在有效期内继续可用。
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { status: true, role: true },
    });
    if (!user) throw errors.invalidApiKey();
    if (user.status === 'DISABLED') throw errors.userDisabled();
    if (user.role !== 'admin') throw errors.forbidden('Admin access required');
    req.admin = { userId: payload.sub, keyId: 'jwt' };
    return;
  }

  const keyHash = sha256(token);
  const apiKey = await prisma.apiKey.findUnique({
    where: { keyHash },
    include: { user: true },
  });
  if (!apiKey || apiKey.status !== 'ACTIVE') throw errors.invalidApiKey();
  if (apiKey.expiresAt && new Date(apiKey.expiresAt) < new Date()) {
    throw errors.expiredApiKey();
  }
  if (apiKey.user.status === 'DISABLED') throw errors.userDisabled();
  if (apiKey.user.role !== 'admin') throw errors.forbidden('Admin access required');

  req.admin = { userId: apiKey.userId, keyId: apiKey.id };
}
