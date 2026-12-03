import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma, errors } from '@llmrouter/shared';

const createSchema = z.object({
  modelId: z.string().min(1),
  name: z.string().min(1),
  url: z.string().min(1),
  protocol: z.enum(['openai', 'anthropic', 'native', 'grpc']).default('openai'),
  priority: z.number().int().optional(),
  weight: z.number().int().positive().optional(),
  maxConcurrency: z.number().int().positive().optional(),
  healthCheck: z.record(z.unknown()).optional(),
});

const patchSchema = z.object({
  name: z.string().min(1).optional(),
  url: z.string().min(1).optional(),
  priority: z.number().int().optional(),
  weight: z.number().int().positive().optional(),
  maxConcurrency: z.number().int().positive().optional(),
  status: z.enum(['ONLINE', 'OFFLINE', 'DEGRADED']).optional(),
  healthCheck: z.record(z.unknown()).optional(),
});

export async function registerBackendRoutes(app: FastifyInstance): Promise<void> {
  app.post('/backends', async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) throw errors.invalidRequest('invalid body', 'body');
    const model = await prisma.model.findUnique({ where: { id: parsed.data.modelId } });
    if (!model) throw errors.invalidRequest('modelId not found', 'modelId');

    const protocolMap = { openai: 'OPENAI', anthropic: 'ANTHROPIC', native: 'NATIVE', grpc: 'GRPC' } as const;

    const backend = await prisma.$transaction(async (tx) => {
      const created = await tx.backend.create({
        data: {
          modelId: parsed.data.modelId,
          name: parsed.data.name,
          url: parsed.data.url,
          protocol: protocolMap[parsed.data.protocol],
          priority: parsed.data.priority ?? 0,
          weight: parsed.data.weight ?? 1,
          maxConcurrency: parsed.data.maxConcurrency ?? 10,
          healthCheck: (parsed.data.healthCheck as any) ?? undefined,
        },
      });
      await tx.route.create({
        data: {
          modelId: parsed.data.modelId,
          backendId: created.id,
          priority: parsed.data.priority ?? 0,
          weight: parsed.data.weight ?? 1,
        },
      });
      return created;
    });

    reply.code(201).send({
      id: backend.id,
      modelId: backend.modelId,
      name: backend.name,
      url: backend.url,
      protocol: backend.protocol,
      priority: backend.priority,
      weight: backend.weight,
      maxConcurrency: backend.maxConcurrency,
      status: backend.status,
    });
  });

  app.get('/backends', async (_req, reply) => {
    const backends = await prisma.backend.findMany({
      orderBy: [{ priority: 'asc' }, { createdAt: 'desc' }],
      include: { model: { select: { name: true } } },
    });
    reply.send({
      data: backends.map((b) => ({
        id: b.id,
        modelId: b.modelId,
        modelName: b.model.name,
        name: b.name,
        url: b.url,
        protocol: b.protocol,
        priority: b.priority,
        weight: b.weight,
        maxConcurrency: b.maxConcurrency,
        status: b.status,
        healthCheck: b.healthCheck,
        createdAt: b.createdAt,
      })),
    });
  });

  app.get('/backends/health', async (_req, reply) => {
    const backends = await prisma.backend.findMany();
    reply.send({
      data: backends.map((b) => ({
        id: b.id,
        name: b.name,
        status: b.status,
        updatedAt: b.updatedAt,
      })),
    });
  });

  app.patch('/backends/:id', async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) throw errors.invalidRequest('invalid body', 'body');
    const id = (req.params as any).id;
    const data: any = {};
    if (parsed.data.name !== undefined) data.name = parsed.data.name;
    if (parsed.data.url !== undefined) data.url = parsed.data.url;
    if (parsed.data.priority !== undefined) data.priority = parsed.data.priority;
    if (parsed.data.weight !== undefined) data.weight = parsed.data.weight;
    if (parsed.data.maxConcurrency !== undefined) data.maxConcurrency = parsed.data.maxConcurrency;
    if (parsed.data.status !== undefined) data.status = parsed.data.status;
    if (parsed.data.healthCheck !== undefined) data.healthCheck = parsed.data.healthCheck;
    try {
      const backend = await prisma.backend.update({ where: { id }, data });
      reply.send({ id: backend.id, status: backend.status });
    } catch {
      throw errors.notFound('backend not found');
    }
  });

  app.delete('/backends/:id', async (req, reply) => {
    const id = (req.params as any).id;
    try {
      await prisma.$transaction([
        prisma.route.deleteMany({ where: { backendId: id } }),
        prisma.backend.delete({ where: { id } }),
      ]);
      reply.code(204).send();
    } catch {
      throw errors.notFound('backend not found');
    }
  });
}