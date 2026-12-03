import type { FastifyReply, FastifyRequest } from 'fastify';
import { errors, type LimitRules } from '@llmrouter/shared';
import { sha256 } from '../auth/apiKey';
import { createKeyCache, loadKeyFromDb } from '../auth/cache';
import type { KeyCache, KeyMeta } from '../auth/cache';

let _cache: KeyCache | null = null;
function cache(): KeyCache {
  if (!_cache) {
    _cache = createKeyCache();
  }
  return _cache;
}

export function resolveRateLimit(meta: KeyMeta): LimitRules {
  const k = (meta.key.rateLimit ?? {}) as LimitRules;
  const u = (meta.user.quotaConfig ?? {}) as LimitRules;
  return {
    qps: k.qps ?? u.qps,
    rpm: k.rpm ?? u.rpm,
    tpm: k.tpm ?? u.tpm,
    concurrency: k.concurrency ?? u.concurrency,
  };
}

export async function authenticate(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const auth = req.headers['authorization'] ?? '';
  if (!auth.startsWith('Bearer ')) {
    throw errors.invalidApiKey();
  }

  const key = auth.slice(7).trim();
  const keyHash = sha256(key);

  let meta = await cache().get(keyHash);
  if (!meta) {
    meta = await loadKeyFromDb(keyHash);
    if (meta) await cache().set(keyHash, meta);
  }

  if (!meta) throw errors.invalidApiKey();
  if (meta.key.status === 'REVOKED') throw errors.revokedApiKey();
  if (meta.key.status === 'EXPIRED') throw errors.expiredApiKey();
  if (meta.key.expiresAt && new Date(meta.key.expiresAt) < new Date()) {
    throw errors.expiredApiKey();
  }
  if (meta.user.status === 'DISABLED') throw errors.userDisabled();

  req.ctx = {
    userId: meta.key.userId,
    apiKeyId: meta.key.id,
    requestId:
      (typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id']) ||
      crypto.randomUUID(),    role: meta.user.role,
    rateLimit: resolveRateLimit(meta),
    modelScope: (meta.key.modelScope as string[] | null) ?? null,
    user: meta.user,
    apiKey: meta.key,
  };

  req.headers['x-request-id'] = req.ctx.requestId;
}
