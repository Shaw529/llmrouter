# 06 — 协议适配器与流式处理

## 1. 适配器抽象

网关对外暴露 OpenAI / Anthropic 两种协议；后端支持 openai / anthropic / native / grpc 四种。每个「对外协议 × 后端协议」组合由适配器处理。

```ts
// protocols/adapter.ts
export interface ProtocolAdapter {
  /** 后端协议 */
  protocol: BackendProtocol;

  /**
   * 转发请求到后端。支持流式：流式时返回可写流并逐块回调 onChunk。
   */
  forward(
    req: FastifyRequest,
    backend: Backend,
    opts: ForwardOptions,
  ): Promise<ForwardResult>;
}

export interface ForwardOptions {
  requestId: string;
  /** 对外协议：决定响应如何回给客户端 */
  outbound: 'openai' | 'anthropic';
  /** 是否流式 */
  stream: boolean;
  /** 每次收到后端 chunk（已解析为 JSON）时回调，用于累加 usage */
  onChunk?: (chunk: unknown) => void;
  /** 非流式完整响应体回调 */
  onBody?: (body: unknown) => void;
}

export interface UsageInfo {
  promptTokens: number;
  completionTokens: number;
}
```

### 1.1 转发总控

```ts
// routes/inference.ts 核心伪代码
async function handleChat(req, reply) {
  const { modelName, stream } = parseBody(req.body);
  const ctx = req.ctx;                       // 认证 + 限流已通过
  const backend = await selectBackend(modelName, ctx);

  const adapter = getAdapter(backend.protocol);
  let usage: UsageInfo = { promptTokens: 0, completionTokens: 0 };

  const result = await adapter.forward(req, backend, {
    requestId: ctx.requestId,
    outbound: 'openai',
    stream,
    onChunk: (c) => accumulateUsage(c, usage),   // SSE 累加
    onBody: (b) => { usage = extractUsage(b); },
  });

  reply.raw.statusCode = result.status;
  if (stream) reply.send(result.streamResponse);  // pipe SSE
  else reply.send(result.body);

  // 响应完成后异步结算
  reply.raw.on('finish', () => settleUsage(ctx, usage, ...));
}
```

## 2. 透传适配器

### 2.1 OpenAI → OpenAI（最常用，vLLM / SGLang / TGI 均兼容）

- 后端 `protocol = 'openai'`，`url` 形如 `http://host:8000`。
- 请求路径映射：`/v1/chat/completions` → `${url}/v1/chat/completions`；`/v1/completions`、`/v1/embeddings` 同理。
- **透传**：请求体、查询参数、响应体原样转发，仅：
  - 覆盖 `X-Request-Id` 头为 `requestId`；
  - 注入 `stream_options: { include_usage: true }`（仅流式，用于准确计费，透明不影响客户端）；
  - 不注入 auth 到后端（后端可配置独立鉴权，见 `07` 配置 `BACKEND_API_KEY`）。

### 2.2 Anthropic → Anthropic

- 后端 `protocol = 'anthropic'`，路径 `/v1/messages` → `${url}/v1/messages`。
- 同样透传 + `X-Request-Id`。错误响应保持 Anthropic 结构。

### 2.3 原生透传（native）

- `protocol = 'native'`：网关**不做任何协议理解**，将整条 HTTP 请求（方法、路径、头、体）转发到 `url`，响应原样返回。
- 用于「后端本身是标准协议」场景，追求最低延迟与最小干预。
- 但原生透传下无法提取 usage → 计费退化为「按请求次数 + 估算」，或仅做请求次数计费。

## 3. 协议转换适配器（OpenAI ↔ Anthropic）

用于对外 OpenAI、后端 Anthropic（或反之）的场景。转换集中在 `openai.ts` / `anthropic.ts` 内的映射函数。

### 3.1 请求映射：OpenAI chat/completions → Anthropic messages

| OpenAI 字段 | Anthropic 字段 | 规则 |
|-------------|----------------|------|
| `model` | `model` | 直接映射 |
| `messages[].role=system` | `system`（顶层） | 提取所有 system 消息合并为 `system` 字符串 |
| `messages[].role=user/assistant` | `messages[]` | 直接映射 |
| `max_tokens` | `max_tokens` | 直接映射 |
| `temperature` | `temperature` | 直接映射 |
| `top_p` | `top_p` | 直接映射 |
| `stop` (string \| string[]) | `stop_sequences` | 转成数组 |
| `stream` | `stream` | 直接映射 |
| `tool_calls` / `tools` | `tools` | v1 可先透传，不做深度转换 |

### 3.2 响应映射：Anthropic → OpenAI

| Anthropic 字段 | OpenAI 字段 | 规则 |
|----------------|-------------|------|
| `id` | `id` | 前缀替换为 `chatcmpl-` |
| `type=message` | `object=chat.completion` | 固定 |
| `content[].text` | `choices[0].message.content` | 拼接所有 text 块 |
| `stop_reason` | `choices[0].finish_reason` | `end_turn`→`stop`，`max_tokens`→`length`，`stop_sequence`→`stop` |
| `usage.input_tokens` | `usage.prompt_tokens` | 直接映射 |
| `usage.output_tokens` | `usage.completion_tokens` | 直接映射 |
| — | `usage.total_tokens` | 相加 |
| `role=assistant` | `choices[0].message.role` | 固定 |

反向（OpenAI→Anthropic）为上述逆映射，逻辑对称。

## 4. SSE 流式处理

### 4.1 SSE 结构

```
data: {"id":"...","choices":[{"delta":{"content":"你"}}]}\n\n
data: {"choices":[{"delta":{"content":"好"}}]}\n\n
data: [DONE]\n\n
```

### 4.2 流式转发 + usage 累加

```ts
// protocols/sse.ts
export function pipeSse(source: NodeJS.ReadableStream, sink: NodeJS.WritableStream, onEvent: (obj: any) => void) {
  let buffer = '';
  source.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    let idx;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      const line = raw.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      sink.write(raw + '\n\n');           // 原样透传
      if (payload === '[DONE]') return;
      try { onEvent(JSON.parse(payload)); } catch { /* 忽略非 JSON */ }
    }
  });
  source.on('end', () => sink.end());
}
```

### 4.3 流式 usage 累加规则

- OpenAI 流式：最后一个 chunk（`include_usage` 开启时）含完整 `usage`，直接覆盖累计值；否则累加 `delta.content` 字符并 `estimateTokens`。
- Anthropic 流式：`message_delta` 事件含 `usage.output_tokens`，`message_start` 含 `usage.input_tokens`，据此累加。

```ts
function accumulateUsage(chunk: any, usage: UsageInfo) {
  if (chunk.usage) {
    usage.promptTokens = chunk.usage.prompt_tokens ?? usage.promptTokens;
    usage.completionTokens = chunk.usage.completion_tokens ?? usage.completionTokens;
  }
  // Anthropic 流式事件
  if (chunk.type === 'message_start' && chunk.message?.usage) {
    usage.promptTokens = chunk.message.usage.input_tokens;
  }
  if (chunk.type === 'message_delta' && chunk.usage) {
    usage.completionTokens = chunk.usage.output_tokens;
  }
}
```

### 4.4 转换场景的流式处理

当对外 OpenAI、后端 Anthropic 且流式时，需**逐块转换**：
- 后端 Anthropic 流式事件 `content_block_delta`（`delta.text`）→ OpenAI `choices[0].delta.content`。
- 结束事件 → `[DONE]`。
- 用 `sse.ts` 解析后端流，映射后写回客户端流。

## 5. gRPC 适配器

### 5.1 proto 定义（`packages/gateway/proto/router.proto`）

```proto
syntax = "proto3";
package llmrouter.v1;

service Inference {
  rpc Chat(ChatRequest) returns (stream ChatResponse);
  rpc Embeddings(EmbeddingsRequest) returns (EmbeddingsResponse);
}

message ChatMessage {
  string role = 1;
  string content = 2;
}

message ChatRequest {
  string model = 1;
  repeated ChatMessage messages = 2;
  int32 max_tokens = 3;
  float temperature = 4;
  bool stream = 5;
}

message ChatResponse {
  string id = 1;
  string content = 2;          // 增量文本（流式）或全文（非流式）
  string finish_reason = 3;
  int32 prompt_tokens = 4;
  int32 completion_tokens = 5;
}

message EmbeddingsRequest {
  string model = 1;
  repeated string input = 2;
}

message EmbeddingsResponse {
  repeated Embedding data = 1;
  int32 prompt_tokens = 2;
}

message Embedding {
  int32 index = 1;
  repeated float embedding = 2;
}
```

### 5.2 实现要点

- 后端 `protocol='grpc'`，`url` 存 `host:port`。
- 适配器用 `@grpc/grpc-js` 建立客户端，将 HTTP 请求体映射为 `ChatRequest`，流式响应逐个 `ChatResponse` 转为 OpenAI SSE chunk。
- usage 直接从 `ChatResponse` 的 token 字段读取，无需解析文本。

## 6. usage 提取规范（extractUsage）

各协议统一返回 `UsageInfo`，适配器各自实现 `extractUsage`：

| 协议 | 来源 |
|------|------|
| OpenAI 非流式 | `body.usage.prompt_tokens` / `completion_tokens` |
| OpenAI 流式 | 最后 chunk `usage`（include_usage） |
| Anthropic 非流式 | `body.usage.input_tokens` / `output_tokens` |
| Anthropic 流式 | `message_start` + `message_delta` 事件 |
| gRPC | `ChatResponse.prompt_tokens` / `completion_tokens` |
| native | 无 → `estimateTokens`（按请求/响应字符数估算） |

`estimateTokens(text)`：v1 用 `Math.ceil(text.length / 4)` 近似；精度要求高时接入 tiktoken 分词器。

## 7. 适配器选择

```ts
function getAdapter(protocol: BackendProtocol, outbound: OutboundProtocol): ProtocolAdapter {
  if (protocol === 'openai') return new OpenAIAdapter();
  if (protocol === 'anthropic') return new AnthropicAdapter();
  if (protocol === 'native') return new NativeAdapter();
  if (protocol === 'grpc') return new GrpcAdapter();
}
```
- 转换逻辑内置于 `OpenAIAdapter` / `AnthropicAdapter`：当 `outbound !== protocol` 时启用映射函数，否则纯透传。
