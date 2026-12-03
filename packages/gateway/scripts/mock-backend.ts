import Fastify, { type FastifyReply } from 'fastify';

const app = Fastify({ logger: false });

const MODEL = 'qwen-72b';

app.get('/health', async (_req, reply) => {
  reply.send({ status: 'ok' });
});

app.post('/v1/chat/completions', async (req, reply: FastifyReply) => {
  const body: any = req.body ?? {};
  const isStream = body.stream === true;

  const usage = {
    prompt_tokens: 12,
    completion_tokens: 30,
    total_tokens: 42,
  };

  if (isStream) {
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunks = [
      { id: 'chatcmpl-mock1', object: 'chat.completion.chunk', created: 1710000000, model: MODEL, choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] },
      { id: 'chatcmpl-mock1', object: 'chat.completion.chunk', created: 1710000000, model: MODEL, choices: [{ index: 0, delta: { content: '你' }, finish_reason: null }] },
      { id: 'chatcmpl-mock1', object: 'chat.completion.chunk', created: 1710000000, model: MODEL, choices: [{ index: 0, delta: { content: '好' }, finish_reason: null }] },
      { id: 'chatcmpl-mock1', object: 'chat.completion.chunk', created: 1710000000, model: MODEL, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      { id: 'chatcmpl-mock1', object: 'chat.completion.chunk', created: 1710000000, model: MODEL, choices: [], usage },
    ];
    for (const c of chunks) {
      reply.raw.write(`data: ${JSON.stringify(c)}\n\n`);
    }
    reply.raw.write('data: [DONE]\n\n');
    reply.raw.end();
    return reply;
  }

  reply.send({
    id: 'chatcmpl-mock1',
    object: 'chat.completion',
    created: 1710000000,
    model: MODEL,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: '你好，我是 mock 后端返回的内容。' },
        finish_reason: 'stop',
      },
    ],
    usage,
  });
});

const port = Number(process.env.MOCK_PORT ?? 9999);
app.listen({ host: '127.0.0.1', port }, (err) => {
  if (err) {
    console.error(err);
    process.exit(1);
  }
  console.log(`mock backend listening at http://127.0.0.1:${port}`);
});