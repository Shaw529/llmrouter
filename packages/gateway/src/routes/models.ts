import type { FastifyInstance } from 'fastify';
import { prisma } from '@llmrouter/shared';

export async function registerModelsRoute(app: FastifyInstance): Promise<void> {
  app.get('/v1/models', async (_req, reply) => {
    const models = await prisma.model.findMany({
      where: { enabled: true },
      orderBy: { name: 'asc' },
    });
    reply.send({
      object: 'list',
      data: models.map((m) => ({
        id: m.name,
        object: 'model',
        created: Math.floor(m.createdAt.getTime() / 1000),
        owned_by: m.provider ?? 'llmrouter',
      })),
    });
  });
}
