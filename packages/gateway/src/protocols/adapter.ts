import { PassThrough, type Readable } from 'node:stream';
import type { FastifyRequest } from 'fastify';
import type { Backend } from '@llmrouter/shared';
import type { UsageInfo } from '@llmrouter/shared';

export interface ForwardOptions {
  requestId: string;
  outbound: 'openai' | 'anthropic';
  stream: boolean;
  onChunk?: (chunk: unknown) => void;
  onBody?: (body: unknown) => void;
}

export interface ForwardResult {
  status: number;
  headers: Record<string, string>;
  body?: unknown;
  stream?: Readable;
  usage: UsageInfo;
}

export interface ProtocolAdapter {
  protocol: string;
  forward(
    req: FastifyRequest,
    backend: Backend,
    opts: ForwardOptions,
  ): Promise<ForwardResult>;
}

export interface UsageExtractor {
  (bodyOrChunk: unknown): Partial<UsageInfo> | undefined;
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function extractOpenAiUsage(obj: any): Partial<UsageInfo> | undefined {
  if (!obj) return undefined;
  if (obj.usage) {
    const u = obj.usage;
    if (typeof u.prompt_tokens === 'number' || typeof u.completion_tokens === 'number') {
      return {
        promptTokens: u.prompt_tokens ?? 0,
        completionTokens: u.completion_tokens ?? 0,
      };
    }
  }
  // Anthropic 鍏煎
  if (obj.type === 'message_start' && obj.message?.usage) {
    return { promptTokens: obj.message.usage.input_tokens ?? 0 };
  }
  if (obj.type === 'message_delta' && obj.usage) {
    return { completionTokens: obj.usage.output_tokens ?? 0 };
  }
  if (obj.type === 'message' && obj.usage) {
    return {
      promptTokens: obj.usage.input_tokens ?? 0,
      completionTokens: obj.usage.output_tokens ?? 0,
    };
  }
  return undefined;
}

export function mergeUsage(target: UsageInfo, partial?: Partial<UsageInfo>): void {
  if (!partial) return;
  if (partial.promptTokens) target.promptTokens = partial.promptTokens;
  if (partial.completionTokens) target.completionTokens = partial.completionTokens;
}

// OpenAI 出站格式 -> Anthropic
export function openAiToAnthropic(body: any): any {
  if (!body || typeof body !== 'object') return body;
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const system = messages
    .filter((m: any) => m.role === 'system')
    .map((m: any) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '')))
    .join('\n');
  const rest = messages.filter((m: any) => m.role !== 'system');

  const out: any = { ...body };
  delete out.messages;
  delete out.stop;
  out.messages = rest;
  if (system) out.system = system;
  if (Array.isArray(body.stop)) out.stop_sequences = body.stop;
  else if (typeof body.stop === 'string') out.stop_sequences = [body.stop];
  return out;
}

// Anthropic 入站请求 -> OpenAI 请求（保留 stream 等字段，仅做 messages/system 结构对齐）
export function anthropicRequestToOpenAi(body: any): any {
  if (!body || typeof body !== 'object') return body;
  const extractText = (content: any): string => {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) return content.map((c: any) => (c?.type === 'text' ? c.text : '')).join('');
    return '';
  };
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const system = messages
    .filter((m: any) => m.role === 'system')
    .map((m: any) => extractText(m.content))
    .join('\n');
  const rest = messages
    .filter((m: any) => m.role !== 'system')
    .map((m: any) => ({ role: m.role, content: extractText(m.content) }));
  const out: any = { ...body, messages: rest };
  if (system) out.system = system;
  delete out.stop_sequences;
  if (Array.isArray(body.stop_sequences)) out.stop = body.stop_sequences;
  else if (typeof body.stop_sequences === 'string') out.stop = [body.stop_sequences];
  return out;
}

// Anthropic 入站/出站格式 -> OpenAI
export function anthropicToOpenAi(body: any): any {
  if (!body || typeof body !== 'object') return body;
  const content = Array.isArray(body.content)
    ? body.content
        .map((c: any) => (c?.type === 'text' ? c.text : ''))
        .join('')
    : '';
  const mapStop = (s: string) => {
    if (s === 'end_turn') return 'stop';
    if (s === 'max_tokens') return 'length';
    if (s === 'stop_sequence') return 'stop';
    return s ?? 'stop';
  };
  return {
    id: `chatcmpl-${String(body.id).replace(/^msg_/, '')}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: body.model ?? '',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: mapStop(body.stop_reason),
      },
    ],
    usage: {
      prompt_tokens: body.usage?.input_tokens ?? 0,
      completion_tokens: body.usage?.output_tokens ?? 0,
      total_tokens: (body.usage?.input_tokens ?? 0) + (body.usage?.output_tokens ?? 0),
    },
  };
}

// /v1/chat/completions|/v1/completions -> /v1/messages
export function toAnthropicPath(url: string): string {
  if (url.startsWith('/v1/chat/completions')) return '/v1/messages';
  if (url.startsWith('/v1/completions')) return '/v1/messages';
  return url;
}

// openai chat.completion 响应 -> anthropic message 响应
export function openAiCompletionToAnthropic(res: any): any {
  if (!res || typeof res !== 'object') return res;
  if (res.type === 'message' && res.content) return res;
  const msg = res.choices?.[0]?.message;
  const text = typeof msg?.content === 'string' ? msg.content : '';
  const finish = res.choices?.[0]?.finish_reason;
  const stopReason =
    finish === 'length' ? 'max_tokens' : finish === 'stop' || !finish ? 'end_turn' : finish;
  return {
    id: String(res.id ?? '')
      .replace(/^chatcmpl-/, 'msg_'),
    type: 'message',
    role: 'assistant',
    model: res.model ?? '',
    content: [{ type: 'text', text }],
    stop_reason: stopReason,
    usage: {
      input_tokens: res.usage?.prompt_tokens ?? 0,
      output_tokens: res.usage?.completion_tokens ?? 0,
    },
  };
}

// /v1/messages -> /v1/chat/completions
export function toOpenAiPath(url: string): string {
  if (url.startsWith('/v1/messages')) return '/v1/chat/completions';
  return url;
}

// OpenAI SSE 流 -> Anthropic SSE 流。复用计费已在 pipeSse 层完成，这里仅做格式转换。
// 注意：OpenAI 流式协议的 usage 在最后一块才到达，故 message_start 的 input_tokens 只能给 0，
// 真实 input_tokens 会在客户端侧以 output 统计呈现（anthropic 协议 message_delta 仅含 output_tokens）。
export function openAiStreamToAnthropic(
  source: Readable,
  meta: { model?: string; requestId: string },
): Readable {
  const out = new PassThrough();
  let started = false;
  let blockStarted = false;
  let inputTokens = 0;
  let outputTokens = 0;
  let stopped = false;
  const msgId = 'msg_' + meta.requestId;

  const send = (obj: any) => {
    out.write(`event: ${obj.type}\ndata: ${JSON.stringify(obj)}\n\n`);
  };

  const ensureStart = (model?: string) => {
    if (started) return;
    started = true;
    send({
      type: 'message_start',
      message: {
        id: msgId,
        type: 'message',
        role: 'assistant',
        model: model ?? meta.model ?? 'unknown',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: inputTokens, output_tokens: 0 },
      },
    });
  };

  const ensureBlockStart = () => {
    if (blockStarted) return;
    blockStarted = true;
    send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
  };

  const finish = () => {
    if (stopped) return;
    stopped = true;
    ensureStart();
    if (blockStarted) send({ type: 'content_block_stop', index: 0 });
    send({
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: outputTokens },
    });
    send({ type: 'message_stop' });
    out.end();
  };

  let buffer = '';
  source.on('data', (chunk: Buffer | string) => {
    buffer += chunk.toString('utf8');
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      const line = raw.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') {
        finish();
        continue;
      }
      let obj: any;
      try {
        obj = JSON.parse(payload);
      } catch {
        continue;
      }
      if (obj.usage) {
        inputTokens = obj.usage.prompt_tokens ?? inputTokens;
        outputTokens = obj.usage.completion_tokens ?? outputTokens;
      }
      const choice = obj.choices?.[0];
      if (!choice) continue;
      const delta = choice.delta ?? {};
      const model = obj.model;
      if (delta.role || delta.content) ensureStart(model);
      if (delta.content) {
        ensureBlockStart();
        send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: delta.content } });
      }
      if (choice.finish_reason) finish();
    }
  });

  source.on('end', () => {
    const tail = buffer.trim();
    if (tail.startsWith('data:')) {
      const payload = tail.slice(5).trim();
      if (payload !== '[DONE]') {
        try {
          const obj = JSON.parse(payload);
          if (obj.usage) {
            inputTokens = obj.usage.prompt_tokens ?? inputTokens;
            outputTokens = obj.usage.completion_tokens ?? outputTokens;
          }
        } catch {
          /* ignore */
        }
      }
    }
    finish();
  });

  source.on('error', (e) => {
    finish();
    out.destroy(e);
  });

  return out;
}

// Anthropic SSE 流 -> OpenAI SSE 流（后端为 Anthropic、客户端走 OpenAI 协议的场景）
export function anthropicStreamToOpenAi(
  source: Readable,
  meta: { model?: string; requestId: string },
): Readable {
  const out = new PassThrough();
  const id = `chatcmpl-${meta.requestId}`;
  const created = Math.floor(Date.now() / 1000);
  let roleSent = false;
  let inputTokens = 0;
  let outputTokens = 0;
  let stopped = false;

  const send = (obj: unknown) => out.write(`data: ${JSON.stringify(obj)}\n\n`);
  const chunk = (
    delta: Record<string, unknown>,
    finishReason: string | null = null,
    usage?: unknown,
  ) => ({
    id,
    object: 'chat.completion.chunk',
    created,
    model: meta.model ?? '',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
    ...(usage ? { usage } : {}),
  });

  const finish = (stopReason?: string) => {
    if (stopped) return;
    stopped = true;
    const finishReason =
      !stopReason || stopReason === 'end_turn' || stopReason === 'stop_sequence'
        ? 'stop'
        : stopReason === 'max_tokens'
          ? 'length'
          : stopReason;
    if (!roleSent) {
      roleSent = true;
      send(chunk({ role: 'assistant', content: '' }));
    }
    send(chunk({}, finishReason));
    send(
      chunk({}, null, {
        prompt_tokens: inputTokens,
        completion_tokens: outputTokens,
        total_tokens: inputTokens + outputTokens,
      }),
    );
    out.write('data: [DONE]\n\n');
    out.end();
  };

  const handle = (obj: any) => {
    if (!obj || typeof obj !== 'object') return;
    switch (obj.type) {
      case 'message_start':
        inputTokens = obj.message?.usage?.input_tokens ?? 0;
        break;
      case 'content_block_delta': {
        const text =
          obj.delta?.type === 'text_delta'
            ? obj.delta.text
            : typeof obj.delta?.text === 'string'
              ? obj.delta.text
              : '';
        if (!text) break;
        if (!roleSent) {
          roleSent = true;
          send(chunk({ role: 'assistant', content: '' }));
        }
        send(chunk({ content: text }));
        break;
      }
      case 'message_delta':
        outputTokens = obj.usage?.output_tokens ?? outputTokens;
        if (obj.delta?.stop_reason) finish(obj.delta.stop_reason);
        break;
      case 'message_stop':
        finish();
        break;
      default:
        break;
    }
  };

  const processRaw = (raw: string) => {
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        handle(JSON.parse(payload));
      } catch {
        /* 忽略非 JSON 片段 */
      }
    }
  };

  let buffer = '';
  source.on('data', (piece: Buffer | string) => {
    buffer += piece.toString('utf8');
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      processRaw(raw);
    }
  });
  source.on('end', () => {
    if (buffer.trim()) processRaw(buffer);
    finish();
  });
  source.on('error', (e) => {
    finish();
    out.destroy(e);
  });

  return out;
}

