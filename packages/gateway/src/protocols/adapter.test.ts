import { Readable } from 'node:stream';
import { describe, it, expect } from 'vitest';
import {
  estimateTokens,
  extractOpenAiUsage,
  mergeUsage,
  openAiToAnthropic,
  anthropicRequestToOpenAi,
  anthropicToOpenAi,
  openAiCompletionToAnthropic,
  toAnthropicPath,
  toOpenAiPath,
  openAiStreamToAnthropic,
  anthropicStreamToOpenAi,
} from './adapter';

async function collect(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

describe('usage 提取与合并', () => {
  it('提取 OpenAI usage', () => {
    expect(extractOpenAiUsage({ usage: { prompt_tokens: 12, completion_tokens: 5 } })).toEqual({
      promptTokens: 12,
      completionTokens: 5,
    });
  });

  it('提取 Anthropic message_start / message_delta usage', () => {
    expect(extractOpenAiUsage({ type: 'message_start', message: { usage: { input_tokens: 9 } } })).toEqual({
      promptTokens: 9,
    });
    expect(extractOpenAiUsage({ type: 'message_delta', usage: { output_tokens: 4 } })).toEqual({
      completionTokens: 4,
    });
  });

  it('mergeUsage 累加到目标对象', () => {
    const usage = { promptTokens: 1, completionTokens: 1 };
    mergeUsage(usage, { promptTokens: 10 });
    mergeUsage(usage, { completionTokens: 20 });
    expect(usage).toEqual({ promptTokens: 10, completionTokens: 20 });
  });

  it('estimateTokens 粗略按 4 字符 1 token', () => {
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
  });
});

describe('请求/响应格式转换', () => {
  it('OpenAI -> Anthropic：抽取 system 与 stop_sequences', () => {
    const out = openAiToAnthropic({
      model: 'gpt-4',
      messages: [
        { role: 'system', content: 'be nice' },
        { role: 'user', content: 'hi' },
      ],
      stop: ['END'],
    });
    expect(out.system).toBe('be nice');
    expect(out.stop_sequences).toEqual(['END']);
    expect(out.messages).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('Anthropic 入站 -> OpenAI 入站：保留非 system 消息与 stop', () => {
    const out = anthropicRequestToOpenAi({
      messages: [
        { role: 'user', content: [{ type: 'text', text: '你好' }] },
      ],
      stop_sequences: ['END'],
    });
    expect(out.messages).toEqual([{ role: 'user', content: '你好' }]);
    expect(out.stop).toEqual(['END']);
    expect(out.stop_sequences).toBeUndefined();
  });

  it('Anthropic 响应 -> OpenAI 响应映射 finish_reason', () => {
    const out = anthropicToOpenAi({
      id: 'msg_123',
      model: 'claude-3',
      content: [{ type: 'text', text: 'ok' }],
      stop_reason: 'max_tokens',
      usage: { input_tokens: 3, output_tokens: 2 },
    });
    expect(out.id).toBe('chatcmpl-123');
    expect(out.choices[0].finish_reason).toBe('length');
    expect(out.choices[0].message.content).toBe('ok');
    expect(out.usage.total_tokens).toBe(5);
  });

  it('OpenAI 响应 -> Anthropic 响应', () => {
    const out = openAiCompletionToAnthropic({
      id: 'chatcmpl-abc',
      model: 'gpt-4',
      choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 2, completion_tokens: 1 },
    });
    expect(out.id).toBe('msg_abc');
    expect(out.stop_reason).toBe('end_turn');
    expect(out.content).toEqual([{ type: 'text', text: 'hi' }]);
  });

  it('路径映射', () => {
    expect(toAnthropicPath('/v1/chat/completions')).toBe('/v1/messages');
    expect(toOpenAiPath('/v1/messages')).toBe('/v1/chat/completions');
  });
});

describe('SSE 流格式转换', () => {
  it('OpenAI 流 -> Anthropic 流', async () => {
    const source = Readable.from([
      'data: {"id":"c1","model":"gpt-4","choices":[{"delta":{"role":"assistant","content":"你好"},"finish_reason":null}]}\n\n',
      'data: {"id":"c1","model":"gpt-4","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":5}}\n\n',
      'data: [DONE]\n\n',
    ]);
    const out = await collect(openAiStreamToAnthropic(source, { requestId: 'req-1' }));
    expect(out).toContain('message_start');
    expect(out).toContain('content_block_delta');
    expect(out).toContain('你好');
    expect(out).toContain('message_stop');
  });

  it('Anthropic 流 -> OpenAI 流（含 usage 与 [DONE]）', async () => {
    const source = Readable.from([
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","usage":{"input_tokens":7}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hello"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]);
    const out = await collect(anthropicStreamToOpenAi(source, { requestId: 'req-2', model: 'claude-3' }));
    expect(out).toContain('chat.completion.chunk');
    expect(out).toContain('"content":"hello"');
    expect(out).toContain('"prompt_tokens":7');
    expect(out).toContain('"completion_tokens":3');
    expect(out).toContain('[DONE]');
  });
});
