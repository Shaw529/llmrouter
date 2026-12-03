import Fastify, { type FastifyInstance } from 'fastify';
import { AppError, loadConfig, getLogger, installGracefulShutdown } from '@llmrouter/shared';
import { adminAuth } from './plugins/admin-auth';
import { assertJwtSecret } from './lib/jwt';
import { registerUserRoutes } from './routes/users';
import { registerKeyRoutes } from './routes/keys';
import { registerModelRoutes } from './routes/models';
import { registerBackendRoutes } from './routes/backends';
import { registerStatsRoutes } from './routes/stats';
import { registerAuthRoutes } from './routes/auth';

export async function buildAdminApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: false,
    bodyLimit: 2 * 1024 * 1024,
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof AppError) {
      reply.code(err.status).send({
        error: { message: err.message, type: err.type, param: err.param, code: err.code },
      });
      return;
    }
    if (err.validation) {
      reply.code(400).send({
        error: {
          message: err.message,
          type: 'invalid_request_error',
          param: null,
          code: 'invalid_request',
        },
      });
      return;
    }
    if (typeof err?.statusCode === 'number' && err.statusCode !== 500) {
      reply.code(err.statusCode).send({
        error: { message: err.message, type: 'invalid_request_error', param: null, code: 'invalid_request' },
      });
      return;
    }
    getLogger().error({ err, url: req.url }, 'admin unhandled error');
    reply.code(500).send({
      error: { message: 'Internal error', type: 'server_error', param: null, code: 'internal_error' },
    });
  });

  app.addHook('preHandler', adminAuth);
  await app.register(
    async (sub) => {
      sub.register(registerUserRoutes);
      sub.register(registerKeyRoutes);
      sub.register(registerModelRoutes);
      sub.register(registerBackendRoutes);
      sub.register(registerStatsRoutes);
      sub.register(registerAuthRoutes);
    },
    { prefix: '/admin' },
  );

  return app;
}

export async function startAdmin(): Promise<void> {
  const config = loadConfig();
  const logger = getLogger();
  assertJwtSecret();
  const app = await buildAdminApp();
  installGracefulShutdown({ close: () => app.close() });
  app.listen({ host: config.host, port: config.adminPort }, (err, address) => {
    if (err) {
      logger.error({ err }, 'admin listen failed');
      process.exit(1);
    }
    logger.info(`admin API listening at ${address}`);
  });
}