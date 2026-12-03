import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { Backend } from '@llmrouter/shared';
import { httpForward } from './openai';

// httpForward 内部会调用 loadConfig()，需要 DATABASE_URL 才能通过配置校验（不会真正连库）。
process.env.DATABASE_URL = process.env.DATABASE_URL || 'mysql://u:p@localhost:3306/db';

let server: Server;
let base = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    if ((req.url ?? '').startsWith('/ok')) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"choices":[{"index":0,"delta":{"content":"hi"}}]}\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'boom' } }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const backend = (): Backend => ({ id: 'b1', url: base, protocol: 'OPENAI' }) as any;
const fakeReq = (url: string) =>
  ({ url, method: 'POST', body: { model: 'm', stream: true } }) as any;
const opts = (stream: boolean) => ({ requestId: 'r1', outbound: 'openai' as const, stream }) as any;
const extractor = (() => ({ promptTokens: 0, completionTokens: 0 })) as any;

function collect(stream: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    let out = '';
    stream.on('data', (c: Buffer | string) => (out += c.toString()));
    stream.on('end', () => resolve(out));
    stream.on('error', reject);
  });
}

describe('httpForward 流式行为', () => {
  it('上游成功时透传 SSE', async () => {
    const r = await httpForward(fakeReq('/ok/v1/chat/completions'), backend(), opts(true), extractor);
    expect(r.status).toBe(200);
    expect(r.stream).toBeTruthy();
    const text = await collect(r.stream!);
    expect(text).toContain('"content":"hi"');
    expect(text).toContain('[DONE]');
  });

  it('上游错误时返回 JSON body 且不返回 stream（便于故障转移）', async () => {
    const r = await httpForward(fakeReq('/err/v1/chat/completions'), backend(), opts(true), extractor);
    expect(r.status).toBe(500);
    expect(r.stream).toBeUndefined();
    expect((r.body as any).error.message).toBe('boom');
  });
});
