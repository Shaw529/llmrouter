import { PassThrough, type Readable } from 'node:stream';

/**
 * 解析 SSE 流，原样透传给 out，同时回调每个 data 事件。
 */
export function pipeSse(
  source: Readable,
  onEvent: (obj: unknown) => void,
  onEnd?: () => void,
): PassThrough {
  const out = new PassThrough();
  let buffer = '';

  source.on('data', (chunk: Buffer | string) => {
    const text = chunk.toString('utf8');
    buffer += text;
    out.write(text);
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      const line = raw.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        onEvent(JSON.parse(payload));
      } catch {
        /* 忽略非 JSON 片段 */
      }
    }
  });

  source.on('end', () => {
    if (buffer.trim()) {
      out.write(buffer);
      const line = buffer.trim();
      if (line.startsWith('data:')) {
        const payload = line.slice(5).trim();
        if (payload !== '[DONE]') {
          try {
            onEvent(JSON.parse(payload));
          } catch {
            /* ignore */
          }
        }
      }
      buffer = '';
    }
    out.end();
    onEnd?.();
  });

  source.on('error', (e) => {
    out.destroy(e);
    onEnd?.();
  });

  return out;
}
