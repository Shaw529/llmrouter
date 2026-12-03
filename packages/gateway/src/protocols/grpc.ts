import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import type { FastifyRequest } from 'fastify';
import type { Backend } from '@llmrouter/shared';
import { getLogger } from '@llmrouter/shared';
import { type ProtocolAdapter, type ForwardOptions, type ForwardResult } from './adapter';

const logger = getLogger();
const PROTO_PATH = resolve(__dirname, '../../proto/router.proto');

interface ChatMsg {
  role: string;
  content: string;
}

function loadProto() {
  const options: protoLoader.Options = {
    keepCase: true,
    longs: String,
    enums: String,
    defaults: true,
    oneofs: true,
  };
  const pkgDef = protoLoader.loadSync(PROTO_PATH, options);
  const proto = grpc.loadPackageDefinition(pkgDef) as any;
  return proto.llmrouter.v1.Inference;
}

const clients = new Map<string, any>();

function getClient(address: string): any {
  if (clients.has(address)) return clients.get(address);
  const Service = loadProto();
  const client = new Service(address, grpc.credentials.createInsecure());
  clients.set(address, client);
  return client;
}

export class GrpcAdapter implements ProtocolAdapter {
  protocol = 'grpc';

  async forward(req: FastifyRequest, backend: Backend, opts: ForwardOptions): Promise<ForwardResult> {
    const address = backend.url.replace(/^https?:\/\//, '');
    const client = getClient(address);
    const body: any = req.body ?? {};

    const messages: ChatMsg[] = Array.isArray(body.messages)
      ? body.messages.map((m: any) => ({
          role: String(m.role ?? 'user'),
          content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''),
        }))
      : [];

    const request: any = {
      model: body.model ?? '',
      messages,
      max_tokens: body.max_tokens ?? 256,
      temperature: body.temperature ?? 1,
      stream: opts.stream,
    };

    return new Promise<ForwardResult>((resolveResult, reject) => {
      const call = client.Chat(request);
      const usage = { promptTokens: 0, completionTokens: 0 };
      let fullContent = '';
      const chunks: string[] = [];

if (opts.stream) {
        const out = new PassThrough();

        call.on('data', (resp: any) => {
          usage.promptTokens = resp.prompt_tokens ?? usage.promptTokens;
          usage.completionTokens = resp.completion_tokens ?? usage.completionTokens;
          fullContent += resp.content ?? '';
          const chunk = {
            id: `chatcmpl-${resp.id ?? 'grpc'}`,
            object: 'chat.completion.chunk',
            created: Math.floor(Date.now() / 1000),
            model: body.model,
            choices: [{ index: 0, delta: { content: resp.content ?? '' }, finish_reason: null }],
          };
          out.write(`data: ${JSON.stringify(chunk)}\n\n`);
          if (resp.finish_reason) {
            const finalChunk = {
              ...chunk,
              choices: [{ index: 0, delta: {}, finish_reason: resp.finish_reason }],
            };
            out.write(`data: ${JSON.stringify(finalChunk)}\n\n`);
          }
        });

        call.on('end', () => {
          out.write('data: [DONE]\n\n');
          out.end();
          resolveResult({ status: 200, headers: { 'content-type': 'text/event-stream' }, stream: out, usage });
        });

        call.on('error', (err: any) => {
          logger.error({ err, backend: backend.url }, 'grpc stream error');
          out.destroy(err);
          reject(err);
        });
        return;
      }

      // 非流式
      call.on('data', (resp: any) => {
        usage.promptTokens = resp.prompt_tokens ?? usage.promptTokens;
        usage.completionTokens = resp.completion_tokens ?? usage.completionTokens;
        fullContent += resp.content ?? '';
        if (resp.finish_reason) chunks.push(resp.finish_reason);
      });
      call.on('end', () => {
        const finishReason = chunks[chunks.length - 1] ?? 'stop';
        resolveResult({
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: {
            id: 'chatcmpl-grpc',
            object: 'chat.completion',
            created: Math.floor(Date.now() / 1000),
            model: body.model,
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: fullContent },
                finish_reason: finishReason,
              },
            ],
            usage: {
              prompt_tokens: usage.promptTokens,
              completion_tokens: usage.completionTokens,
              total_tokens: usage.promptTokens + usage.completionTokens,
            },
          },
          usage,
        });
      });
      call.on('error', (err: any) => {
        logger.error({ err, backend: backend.url }, 'grpc error');
        reject(err);
      });
    });
  }
}

