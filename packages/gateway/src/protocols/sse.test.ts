import { Readable } from 'node:stream';
import { describe, it, expect } from 'vitest';
import { pipeSse } from './sse';

async function collect(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

describe('pipeSse', () => {
  it('原样透传字节流，同时解析 data 事件', async () => {
    const raw = [
      'data: {"a":1}\n\n',
      'data: {"b":2}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    const events: unknown[] = [];
    const out = pipeSse(Readable.from([raw]), (obj) => events.push(obj));
    expect(await collect(out)).toBe(raw);
    expect(events).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it('处理跨 chunk 的事件边界与尾部未换行数据', async () => {
    const events: unknown[] = [];
    const out = pipeSse(
      Readable.from(['data: {"x":1}\n\ndata: {"x":2}']),
      (obj) => events.push(obj),
    );
    await collect(out);
    expect(events).toEqual([{ x: 1 }, { x: 2 }]);
  });

  it('忽略非法 JSON 片段', async () => {
    const events: unknown[] = [];
    const out = pipeSse(Readable.from(['data: not-json\n\n']), (obj) => events.push(obj));
    await collect(out);
    expect(events).toEqual([]);
  });
});
