import type { FastifyRequest } from 'fastify';
import type { Backend } from '@llmrouter/shared';
import {
  type ProtocolAdapter,
  type ForwardOptions,
  type ForwardResult,
  extractOpenAiUsage,
  openAiToAnthropic,
  anthropicToOpenAi,
  anthropicStreamToOpenAi,
  toAnthropicPath,
} from './adapter';
import { httpForward } from './openai';

export class AnthropicAdapter implements ProtocolAdapter {
  protocol = 'anthropic';

  async forward(req: FastifyRequest, backend: Backend, opts: ForwardOptions): Promise<ForwardResult> {
    const clientIsOpenAi = opts.outbound === 'openai';
    const result = await httpForward(
      req,
      backend,
      opts,
      (chunk) => extractOpenAiUsage(chunk),
      (body) => (clientIsOpenAi ? openAiToAnthropic(body) : body),
      (url) => (clientIsOpenAi ? toAnthropicPath(url) : url),
    );

    // 后端(anthropic) 响应转换回客户端格式
    if (!opts.stream && result.body && typeof result.body === 'object') {
      result.body = clientIsOpenAi ? anthropicToOpenAi(result.body) : result.body;
    }
    if (opts.stream && result.stream && clientIsOpenAi) {
      result.stream = anthropicStreamToOpenAi(result.stream, {
        model: (req.body as any)?.model,
        requestId: opts.requestId,
      });
    }
    return result;
  }
}
