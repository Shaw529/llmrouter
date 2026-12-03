import Fastify, { type FastifyInstance } from 'fastify';
import { getLogger, loadConfig, installGracefulShutdown } from '@llmrouter/shared';
import { errorHandler } from './plugins/error-handler';
import { authenticate } from './plugins/auth';
import { startHealthCheck } from './router/health';
import { registerInferenceRoutes } from './routes/inference';
import { registerModelsRoute } from './routes/models';
import { registerHealthRoute } from './routes/healthz';

export async function buildGatewayApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: false,
    bodyLimit: 10 * 1024 * 1024,
    requestIdHeader: 'x-request-id',
    requestIdLogLabel: 'request_id',
  });

  app.setErrorHandler(errorHandler);

  app.register(registerHealthRoute);

  // 推理接口：认证保护
  app.register(async (sub) => {
    sub.addHook('preHandler', authenticate);
    await sub.register(registerInferenceRoutes);
    await sub.register(registerModelsRoute);
  });

  return app;
}

export async function startGateway(): Promise<void> {
  const config = loadConfig();
  const logger = getLogger();
  const app = await buildGatewayApp();

  startHealthCheck();

  installGracefulShutdown({ close: () => app.close() });

  app.listen({ host: config.host, port: config.port }, (err, address) => {
    if (err) {
      logger.error({ err }, 'gateway listen failed');
      process.exit(1);
    }
    logger.info(`gateway listening at ${address}`);
  });
}
