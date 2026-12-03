import type { FastifyInstance } from 'fastify';
import { prisma, getLogger } from '@llmrouter/shared';

const logger = getLogger();

export async function registerHealthRoute(app: FastifyInstance): Promise<void> {
  app.get('/healthz', async (_req, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      reply.send({ status: 'ok' });
    } catch (e) {
      logger.error({ err: e }, 'healthz db check failed');
      reply.code(503).send({ status: 'degraded' });
    }
  });
}
