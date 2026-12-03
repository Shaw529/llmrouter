import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { AppError, getLogger } from '@llmrouter/shared';

const logger = getLogger();

export function errorHandler(
  err: FastifyError | AppError,
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const requestId =
    typeof req.headers['x-request-id'] === 'string'
      ? req.headers['x-request-id']
      : undefined;

  if (err instanceof AppError) {
    reply
      .code(err.status)
      .header('X-Request-Id', requestId ?? '')
      .send({
        error: {
          message: err.message,
          type: err.type,
          param: err.param,
          code: err.code,
        },
      });
    return;
  }

  // Fastify 内置校验错误（400）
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

  // Fastify 内置的 4xx 错误（如非法 JSON、Content-Length 不匹配）应保留原状态码，
  // 之前统一兜底成 500 会误导客户端。
  const statusCode =
    typeof (err as any)?.statusCode === 'number' ? (err as any).statusCode : 0;
  if (statusCode >= 400 && statusCode < 500) {
    reply
      .code(statusCode)
      .header('X-Request-Id', requestId ?? '')
      .send({
        error: {
          message: err.message,
          type: 'invalid_request_error',
          param: null,
          code: 'invalid_request',
        },
      });
    return;
  }

  logger.error({ err, requestId, method: req.method, url: req.url }, 'unhandled error');
  reply.code(500).send({
    error: {
      message: 'Internal error',
      type: 'server_error',
      param: null,
      code: 'internal_error',
    },
  });
}
