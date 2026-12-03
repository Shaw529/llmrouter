import type { RequestContext } from '@llmrouter/shared';

declare module 'fastify' {
  interface FastifyRequest {
    ctx: RequestContext;
  }
}

export {};
