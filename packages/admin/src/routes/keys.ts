import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma, errors, generateApiKey, invalidateKeyCache } from '@llmrouter/shared';

const createSchema = z.object({
  userId: z.string().min(1),
  name: z.string().min(1),
  expiresAt: z.string().datetime().optional().nullable(),
  rateLimit: z
    .object({
      qps: z.number().int().positive().optional(),
      rpm: z.number().int().positive().optional(),
      tpm: z.number().int().positive().optional(),
      concurrency: z.number().int().positive().optional(),
    })
    .optional(),
  modelScope: z.array(z.string()).optional(),
});

const patchSchema = z.object({
  name: z.string().min(1).optional(),
  status: z.enum(['ACTIVE', 'REVOKED', 'EXPIRED']).optional(),
  rateLimit: z.record(z.unknown()).optional().nullable(),
  modelScope: z.array(z.string()).optional().nullable(),
  expiresAt: z.string().datetime().optional().nullable(),
});

export async function registerKeyRoutes(app: FastifyInstance): Promise<void> {
  app.post('/keys', async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) throw errors.invalidRequest('invalid body', 'body');
    const user = await prisma.user.findUnique({ where: { id: parsed.data.userId } });
    if (!user) throw errors.invalidRequest('userId not found', 'userId');

    const { plaintext, hash, prefix } = generateApiKey();
    const apiKey = await prisma.apiKey.create({
      data: {
        userId: parsed.data.userId,
        name: parsed.data.name,
        keyHash: hash,
        keyPrefix: prefix,
        expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null,
        rateLimit: (parsed.data.rateLimit as any) ?? undefined,
        modelScope: (parsed.data.modelScope as any) ?? undefined,
      },
    });

    reply.code(201).send({
      id: apiKey.id,
      key: plaintext,
      keyPrefix: apiKey.keyPrefix,
      name: apiKey.name,
      expiresAt: apiKey.expiresAt,
      rateLimit: apiKey.rateLimit,
      modelScope: apiKey.modelScope,
    });
  });

  app.get('/keys', async (req, reply) => {
    const page = Math.max(1, Number((req.query as any)?.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number((req.query as any)?.pageSize ?? 20)));
    const where: any = {};
    if (typeof (req.query as any)?.userId === 'string') where.userId = (req.query as any).userId;
    const [total, keys] = await Promise.all([
      prisma.apiKey.count({ where }),
      prisma.apiKey.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { user: { select: { name: true } } },
      }),
    ]);
    reply.send({
      data: keys.map((k) => ({
        id: k.id,
        userId: k.userId,
        userName: k.user.name,
        name: k.name,
        keyPrefix: k.keyPrefix,
        status: k.status,
        expiresAt: k.expiresAt,
        rateLimit: k.rateLimit,
        modelScope: k.modelScope,
        lastUsedAt: k.lastUsedAt,
        createdAt: k.createdAt,
      })),
      total,
      page,
      pageSize,
    });
  });

  app.patch('/keys/:id', async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) throw errors.invalidRequest('invalid body', 'body');
    const id = (req.params as any).id;
    const existing = await prisma.apiKey.findUnique({ where: { id } });
    if (!existing) throw errors.notFound('key not found');

    const data: any = {};
    if (parsed.data.name !== undefined) data.name = parsed.data.name;
    if (parsed.data.status !== undefined) data.status = parsed.data.status;
    if (parsed.data.rateLimit !== undefined)
      data.rateLimit = parsed.data.rateLimit === null ? null : parsed.data.rateLimit;
    if (parsed.data.modelScope !== undefined)
      data.modelScope = parsed.data.modelScope === null ? null : parsed.data.modelScope;
    if (parsed.data.expiresAt !== undefined)
      data.expiresAt = parsed.data.expiresAt === null ? null : new Date(parsed.data.expiresAt);

    const updated = await prisma.apiKey.update({ where: { id }, data });
    await invalidateKeyCache(updated.keyHash);
    reply.send({ id: updated.id, status: updated.status });
  });

  app.delete('/keys/:id', async (req, reply) => {
    const id = (req.params as any).id;
    const existing = await prisma.apiKey.findUnique({ where: { id } });
    if (!existing) throw errors.notFound('key not found');
    await prisma.apiKey.update({ where: { id }, data: { status: 'REVOKED' } });
    await invalidateKeyCache(existing.keyHash);
    reply.code(204).send();
  });
}