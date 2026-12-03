import { Readable } from 'node:stream';
import type { FastifyRequest } from 'fastify';
import type { Backend } from '@llmrouter/shared';
import { loadConfig } from '@llmrouter/shared';
import {
  type ProtocolAdapter,
  type ForwardOptions,
  type ForwardResult,
  type UsageExtractor,
  extractOpenAiUsage,
  mergeUsage,
  openAiCompletionToAnthropic,
  openAiStreamToAnthropic,
  anthropicRequestToOpenAi,
  toOpenAiPath,
} from './adapter';
import { pipeSse } from './sse';

/**
 * 通用 HTTP 转发：非流式时读取 JSON 返回；流式时透传 SSE 并解析 usage。
 */
export async function httpForward(
  req: FastifyRequest,
  backend: Backend,
  opts: ForwardOptions,
  extractor: UsageExtractor,
  transformBody?: (body: unknown) => unknown,
  transformPath?: (url: string) => string,
): Promise<ForwardResult> {
  const config = loadConfig();
  const base = backend.url.replace(/\/$/, '');
  const path = transformPath ? transformPath(req.url) : req.url;
  const target = base + path;

  let body: unknown = req.body;
  if (transformBody) body = transformBody(body);

  // 流式请求注入 include_usage（仅 chat completions）
  if (opts.stream && body && typeof body === 'object' && !(body as any).stream_options) {
    (body as any).stream_options = { include_usage: true };
  }

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-request-id': opts.requestId,
    accept: opts.stream ? 'text/event-stream' : 'application/json',
  };
  if (config.backendApiKey) {
    headers['authorization'] = `Bearer ${config.backendApiKey}`;
  }

  const controller = new AbortController();
  const timeoutTimer = setTimeout(() => controller.abort(), 120_000);

  const usage: { promptTokens: number; completionTokens: number } = { promptTokens: 0, completionTokens: 0 };

  let response: Response;
  try {
    response = await fetch(target, {
      method: req.method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (e: any) {
    clearTimeout(timeoutTimer);
    if (e?.name === 'AbortError') {
      const err = new Error('backend timeout') as any;
      err.status = 504;
      throw err;
    }
    throw e;
  }

  const respHeaders: Record<string, string> = {
    'content-type': response.headers.get('content-type') ?? 'application/json',
  };

  // 仅当上游成功时才按 SSE 透传；错误响应按 JSON 读取，便于错误分支返回真实 body 并支持重试。
  if (opts.stream && response.ok && response.body) {
    const nodeStream = Readable.fromWeb(response.body as any);
    const pass = pipeSse(nodeStream, (chunk) => {
      mergeUsage(usage, extractor(chunk));
      opts.onChunk?.(chunk);
    });
    clearTimeout(timeoutTimer);
    return { status: response.status, headers: respHeaders, stream: pass, usage };
  }

  clearTimeout(timeoutTimer);
  let data: unknown = null;
  const text = await response.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  mergeUsage(usage, extractor(data));
  opts.onBody?.(data);
  return { status: response.status, headers: respHeaders, body: data, usage };
}

export class OpenAIAdapter implements ProtocolAdapter {
  protocol = 'openai';

  async forward(req: FastifyRequest, backend: Backend, opts: ForwardOptions): Promise<ForwardResult> {
    // 客户端为 anthropic 协议：入站转 openai 出站，响应再转回 anthropic
    const clientIsAnthropic = opts.outbound === 'anthropic';
    const result = await httpForward(
      req,
      backend,
      opts,
      (chunk) => extractOpenAiUsage(chunk),
      (body) => (clientIsAnthropic ? anthropicRequestToOpenAi(body) : body),
      (url) => (clientIsAnthropic ? toOpenAiPath(url) : url),
    );
    if (clientIsAnthropic && !opts.stream && result.body && typeof result.body === 'object') {
      result.body = openAiCompletionToAnthropic(result.body);
    }
    if (clientIsAnthropic && opts.stream && result.stream) {
      result.stream = openAiStreamToAnthropic(result.stream, {
        model: (req.body as any)?.model,
        requestId: opts.requestId,
      });
    }
    return result;
  }
}
