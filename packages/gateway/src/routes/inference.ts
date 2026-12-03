import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import {
  prisma,
  errors,
  getLogger,
  loadConfig,
  trackPromise,
  type UsageInfo,
} from '@llmrouter/shared';
import { canAccess } from '../auth/permission';
import { getRateLimiter } from '../ratelimit';
import { selectBackend, incrementInFlight, decrementInFlight, loadModelByName } from '../router/select';
import { getAdapterForBackend } from '../protocols';
import { extractOpenAiUsage, mergeUsage } from '../protocols';
import { settleUsage, preCheckBalance } from '../metering/billing';
import type { RequestContext } from '@llmrouter/shared';

const logger = getLogger();

async function recordRateLimitEvent(ctx: RequestContext, rule: string, limit: number) {
  try {
    await prisma.rateLimitEvent.create({
      data: { apiKeyId: ctx.apiKeyId, userId: ctx.userId, rule, limit },
    });
  } catch (e) {
    logger.error({ err: e }, 'record rate limit event failed');
  }
}

function getModelName(body: any): string | undefined {
  return typeof body?.model === 'string' ? body.model : undefined;
}

function isStreamRequest(body: any): boolean {
  return body?.stream === true;
}

async function handleInference(
  req: FastifyRequest,
  reply: FastifyReply,
  outbound: 'openai' | 'anthropic',
) {
  const ctx = req.ctx;
  const body: any = req.body ?? {};
  const modelName = getModelName(body);
  if (!modelName) throw errors.invalidRequest('model is required', 'model');

  // 模型权限
  if (!canAccess(ctx.modelScope, modelName)) {
    throw errors.noModelPermission(`No permission for model: ${modelName}`);
  }

  // 查模型（短 TTL 缓存，避免热路径每次查库）
  const model = await loadModelByName(modelName);
  if (!model || !model.enabled) throw errors.modelNotFound();

  const config = loadConfig();
  const rl = getRateLimiter();
  const scope = ctx.apiKeyId;
  const stream = isStreamRequest(body);

  // 并发槽（Redis 模式为跨实例信号量）
  if (!(await rl.acquireConcurrency(scope, ctx.rateLimit.concurrency ?? Infinity))) {
    await recordRateLimitEvent(ctx, 'concurrency', ctx.rateLimit.concurrency ?? 0);
    throw errors.rateLimitExceeded('Concurrency limit exceeded');
  }
  let slotHeld = true;
  const release = () => {
    if (slotHeld) {
      slotHeld = false;
      void rl.releaseConcurrency(scope);
    }
  };

  // 已预留的 TPM 配额，结算时按实际用量校正
  let reservedTokens = 0;
  const rollbackTokens = () => {
    if (reservedTokens <= 0) return;
    const reserved = reservedTokens;
    reservedTokens = 0;
    void rl.recordTokens(scope, 0, 60, reserved);
  };

  try {
    // qps / rpm
    for (const [rule, windowSec] of [
      ['qps', 1],
      ['rpm', 60],
    ] as const) {
      const limit = ctx.rateLimit[rule] ?? Infinity;
      const d = await rl.checkRequest(scope, limit, windowSec);
      if (!d.allowed) {
        await recordRateLimitEvent(ctx, rule, limit);
        reply.header('Retry-After', String(d.retryAfterSec));
        throw errors.rateLimitExceeded(`Rate limit exceeded: ${rule}`);
      }
    }

    // tpm：原子预留 + 结束后校正，避免并发下“先查后加”突破限额
    const tpm = ctx.rateLimit.tpm ?? Infinity;
    const estimate = Math.max(
      1,
      Math.min(stream ? 1 : typeof body.max_tokens === 'number' ? body.max_tokens : 1, model.contextWindow),
    );
    const tpmCheck = await rl.reserveTokens(scope, estimate, tpm, 60);
    reservedTokens = tpmCheck.reserved;
    if (!tpmCheck.allowed) {
      await recordRateLimitEvent(ctx, 'tpm', tpm);
      reply.header('Retry-After', String(tpmCheck.retryAfterSec));
      throw errors.rateLimitExceeded('Rate limit exceeded: tpm');
    }

    // 余额预检（可选）：仅非流式 + 有 max_tokens 时估算
    if (config.preCheckBalance && !stream && typeof body.max_tokens === 'number') {
      await preCheckBalance(ctx, Math.min(body.max_tokens, model.contextWindow), model);
    }

    // 路由 + 转发（带故障转移）
    const startTime = Date.now();
    const failedIds = new Set<string>();
    const maxAttempts = 1 + config.maxRetries;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const backend = await selectBackend(model, failedIds);
      incrementInFlight(backend.id);

      const usage: UsageInfo = { promptTokens: 0, completionTokens: 0 };

      try {
        const adapter = getAdapterForBackend(backend);
        const result = await adapter.forward(req, backend, {
          requestId: ctx.requestId,
          outbound,
          stream,
          onChunk: (c) => mergeUsage(usage, extractOpenAiUsage(c)),
          onBody: (b) => mergeUsage(usage, extractOpenAiUsage(b)),
        });

        const isErrorStatus = result.status >= 500;
        // 流式请求在开始向客户端发送（hijack）之前，同样可以安全地故障转移到下一个后端。
        const canRetry = isErrorStatus && attempt < maxAttempts - 1;

        if (canRetry) {
          failedIds.add(backend.id);
          decrementInFlight(backend.id);
          continue;
        }

        const latencyMs = () => Date.now() - startTime;

        if (stream && result.stream && result.status < 400) {
          reply.hijack();
          reply.raw.statusCode = result.status;
          for (const [k, v] of Object.entries(result.headers)) {
            reply.raw.setHeader(k, v);
          }
          reply.raw.setHeader('X-Request-Id', ctx.requestId);

          // 统一收尾：end / error / 客户端提前断开 三条路径只执行一次。
          let finalized = false;
          const finalize = (statusCode: number, status: 'SUCCESS' | 'ERROR') => {
            if (finalized) return;
            finalized = true;
            decrementInFlight(backend.id);
            release();
            trackPromise(
              settleUsage(ctx, {
                promptTokens: usage.promptTokens,
                completionTokens: usage.completionTokens,
                latencyMs: latencyMs(),
                statusCode,
                status,
                modelId: model.id,
                backendId: backend.id,
                pricing: model,
              }),
            );
            trackPromise(
              rl.recordTokens(scope, usage.promptTokens + usage.completionTokens, 60, reservedTokens),
            );
            reservedTokens = 0;
          };

          result.stream.on('end', () =>
            finalize(result.status, result.status >= 400 ? 'ERROR' : 'SUCCESS'),
          );
          result.stream.on('error', () => finalize(500, 'ERROR'));
          // 客户端提前断开时流可能既没有 end 也没有 error，兜底释放并发槽。
          reply.raw.on('close', () =>
            finalize(result.status, result.status >= 400 ? 'ERROR' : 'SUCCESS'),
          );

          result.stream.pipe(reply.raw);
          return;
        }

        // 非流式：错误响应
        if (result.status >= 400) {
          trackPromise(
            settleUsage(ctx, {
              promptTokens: 0,
              completionTokens: 0,
              latencyMs: latencyMs(),
              statusCode: result.status,
              status: 'ERROR',
              modelId: model.id,
              backendId: backend.id,
              pricing: model,
            }),
          );
          trackPromise(rl.recordTokens(scope, 0, 60, reservedTokens));
          reservedTokens = 0;
          reply.code(result.status).headers(result.headers).send(result.body);
          decrementInFlight(backend.id);
          release();
          return;
        }

        // 非流式：成功响应
        reply.code(result.status).headers(result.headers).send(result.body);
        decrementInFlight(backend.id);
        release();
        trackPromise(
          settleUsage(ctx, {
            promptTokens: usage.promptTokens,
            completionTokens: usage.completionTokens,
            latencyMs: latencyMs(),
            statusCode: result.status,
            status: 'SUCCESS',
            modelId: model.id,
            backendId: backend.id,
            pricing: model,
          }),
        );
        trackPromise(
          rl.recordTokens(scope, usage.promptTokens + usage.completionTokens, 60, reservedTokens),
        );
        reservedTokens = 0;
        return;
      } catch (e: any) {
        decrementInFlight(backend.id);
        // 网络/超时错误可重试
        const retryable = !e?.status || e.status >= 500;
        if (retryable && attempt < maxAttempts - 1) {
          failedIds.add(backend.id);
          continue;
        }
        release();
        rollbackTokens();
        if (e?.status) throw e;
        const err = new Error('backend_unavailable') as any;
        err.status = 502;
        throw err;
      }
    }

    throw errors.backendUnavailable();
  } catch (e) {
    rollbackTokens();
    release();
    throw e;
  }
}

export async function registerInferenceRoutes(app: FastifyInstance): Promise<void> {
  app.post('/v1/chat/completions', async (req, reply) => {
    await handleInference(req, reply, 'openai');
  });
  app.post('/v1/completions', async (req, reply) => {
    await handleInference(req, reply, 'openai');
  });
  app.post('/v1/embeddings', async (req, reply) => {
    await handleInference(req, reply, 'openai');
  });
  app.post('/v1/messages', async (req, reply) => {
    await handleInference(req, reply, 'anthropic');
  });
}
