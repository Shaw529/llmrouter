import { Readable } from 'node:stream';
import type { FastifyRequest } from 'fastify';
import type { Backend } from '@llmrouter/shared';
import { getLogger } from '@llmrouter/shared';
import { type ProtocolAdapter, type ForwardOptions, type ForwardResult } from './adapter';

const logger = getLogger();

/**
 * 原生透传：整条 HTTP 请求转发，响应原样返回，不做协议解析。
 * usage 无法获取，计费退化为 0（仅请求次数计费）。
 */
export class NativeAdapter implements ProtocolAdapter {
  protocol = 'native';

  async forward(req: FastifyRequest, backend: Backend, opts: ForwardOptions): Promise<ForwardResult> {
    const base = backend.url.replace(/\/$/, '');
    const target = base + req.url;

    const headers: Record<string, string> = {
      'x-request-id': opts.requestId,
    };
    for (const [k, v] of Object.entries(req.headers)) {
      if (k === 'host' || k === 'content-length' || k === 'connection') continue;
      if (typeof v === 'string') headers[k] = v;
      else if (Array.isArray(v)) headers[k] = v.join(', ');
    }

    let body: any;
    if (req.body !== undefined) {
      body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    }

    try {
      const response = await fetch(target, {
        method: req.method,
        headers,
        body,
      });

      const respHeaders: Record<string, string> = {};
      response.headers.forEach((v, k) => {
        respHeaders[k] = v;
      });

      if (opts.stream) {
        const nodeStream = Readable.fromWeb(response.body as any);
        return { status: response.status, headers: respHeaders, stream: nodeStream, usage: { promptTokens: 0, completionTokens: 0 } };
      }

      const text = await response.text();
      return {
        status: response.status,
        headers: respHeaders,
        body: text ? JSON.parse(text) : null,
        usage: { promptTokens: 0, completionTokens: 0 },
      };
    } catch (e: any) {
      logger.error({ err: e, backend: backend.url }, 'native forward failed');
      const err = new Error('backend_unavailable') as any;
      err.status = 502;
      throw err;
    }
  }
}
