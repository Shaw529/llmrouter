# 03 — API 规范

> 所有对外推理接口遵循 OpenAI / Anthropic 官方格式，保证现有 SDK 零改动接入。

## 1. 通用约定

### 1.1 认证

推理接口与管理接口都通过请求头认证：

```
Authorization: Bearer <api-key>
```

- 推理接口：任意有效 `ApiKey` 即可。
- 管理接口：仅 `role=admin` 的用户所拥有的 key 可访问；否则返回 403。

### 1.2 请求 ID 与链路追踪

- 网关为每个请求生成 `requestId`（uuid v4），通过响应头 `X-Request-Id` 返回。
- 转发到后端时附带 `X-Request-Id` 头，后端日志可关联。
- 客户端可自带 `X-Request-Id`，网关优先采用，否则生成。

### 1.3 错误响应格式（OpenAI 兼容）

```json
{
  "error": {
    "message": "Insufficient balance",
    "type": "billing_error",
    "param": null,
    "code": "insufficient_balance"
  }
}
```

错误码总表（统一 `code` 取值）：

| HTTP | code | type | 触发场景 |
|------|------|------|----------|
| 400 | `invalid_request` | `invalid_request_error` | 参数缺失/非法 |
| 401 | `invalid_api_key` | `invalid_request_error` | key 不存在 |
| 401 | `expired_api_key` | `invalid_request_error` | key 已过期 |
| 401 | `revoked_api_key` | `invalid_request_error` | key 已吊销 |
| 403 | `no_model_permission` | `permission_error` | 无该模型权限 |
| 404 | `model_not_found` | `invalid_request_error` | 模型不存在/未启用 |
| 429 | `rate_limit_exceeded` | `rate_limit_error` | 触发限流（含 `Retry-After` 头） |
| 429 | `insufficient_balance` | `billing_error` | 余额不足 |
| 502 | `backend_unavailable` | `server_error` | 无可用后端 |
| 504 | `backend_timeout` | `server_error` | 后端超时 |
| 500 | `internal_error` | `server_error` | 网关内部异常 |

### 1.4 分页约定

管理接口列表统一分页参数：`?page=1&pageSize=20`（pageSize 上限 100）。

响应结构：
```json
{ "data": [], "total": 123, "page": 1, "pageSize": 20 }
```

---

## 2. 对外推理接口

### 2.1 POST `/v1/chat/completions`（OpenAI）

请求体（完整字段见 OpenAI 文档，网关透传不校验未知字段）：

```json
{
  "model": "qwen-72b",
  "messages": [
    { "role": "system", "content": "You are helpful." },
    { "role": "user", "content": "Hello" }
  ],
  "stream": false,
  "temperature": 0.7,
  "max_tokens": 1024
}
```

非流式响应（转发后端，兼容 OpenAI）：

```json
{
  "id": "chatcmpl-...",
  "object": "chat.completion",
  "created": 1710000000,
  "model": "qwen-72b",
  "choices": [
    {
      "index": 0,
      "message": { "role": "assistant", "content": "..." },
      "finish_reason": "stop"
    }
  ],
  "usage": { "prompt_tokens": 12, "completion_tokens": 30, "total_tokens": 42 }
}
```

流式（`stream: true`）：响应 `Content-Type: text/event-stream`，逐条转发 `data: {...}` 增量，最后以 `data: [DONE]` 结束。网关在转发时**累加** usage 用于计费，但不在流中注入额外数据。

### 2.2 POST `/v1/completions`（OpenAI 文本补全）

请求/响应同 OpenAI `completions` 格式，字段：`model`、`prompt`、`stream`、`max_tokens` 等。

### 2.3 POST `/v1/embeddings`（OpenAI 向量）

```json
{ "model": "embedding-1", "input": ["text a", "text b"] }
```
响应：OpenAI `embeddings` 格式，含 `data[].embedding` 与 `usage.prompt_tokens`。

### 2.4 POST `/v1/messages`（Anthropic）

```json
{
  "model": "claude-3-like",
  "max_tokens": 1024,
  "messages": [
    { "role": "user", "content": "Hello" }
  ],
  "stream": false
}
```
响应遵循 Anthropic `messages` 格式（`id`/`type`/`role`/`content`/`stop_reason`/`usage`）。错误响应在该端点下转为 Anthropic 错误结构（见 `06` 文档）。

### 2.5 GET `/v1/models`

```json
{
  "object": "list",
  "data": [
    { "id": "qwen-72b", "object": "model", "created": 1710000000, "owned_by": "org" }
  ]
}
```
仅返回 `enabled=true` 的模型。

---

## 3. 管理接口（前缀 `/admin`）

> 全部需要 admin 身份。以下给出核心端点；请求/响应字段名与数据库字段一一对应。

### 3.1 用户 Users

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/admin/users` | 创建用户 |
| GET | `/admin/users` | 用户列表（分页） |
| GET | `/admin/users/:id` | 用户详情（含余额） |
| PATCH | `/admin/users/:id` | 更新状态/配额 |
| POST | `/admin/users/:id/recharge` | 充值 |
| GET | `/admin/users/:id/usage` | 该用户用量明细（分页，可按 modelId/日期过滤） |

创建用户请求：
```json
{ "name": "张三", "email": "zhangsan@example.com", "role": "user" }
```

充值请求：
```json
{ "amount": 100.000000, "note": "手动充值 100 元" }
```
> 充值必须写入 `BillingTransaction(type=RECHARGE)`，并原子增加余额。

### 3.2 API Key Keys

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/admin/keys` | 生成 key |
| GET | `/admin/keys` | 列表（仅返回 `keyPrefix`，不返回明文/哈希） |
| PATCH | `/admin/keys/:id` | 更新限流/模型范围/状态 |
| DELETE | `/admin/keys/:id` | 吊销（软删，置 status=REVOKED） |

生成 key 请求：
```json
{
  "userId": "cuid...",
  "name": "生产环境",
  "expiresAt": null,
  "rateLimit": { "qps": 5, "rpm": 100, "tpm": 200000, "concurrency": 2 },
  "modelScope": ["*"]
}
```

生成 key 响应（**明文 key 仅此一次返回**）：
```json
{
  "id": "cuid...",
  "key": "sk-llmr-<32位随机>",
  "keyPrefix": "sk-llmr-x",
  "name": "生产环境",
  "rateLimit": { "qps": 5 },
  "modelScope": ["*"]
}
```

### 3.3 模型 Models

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/admin/models` | 注册模型 |
| GET | `/admin/models` | 列表 |
| PATCH | `/admin/models/:id` | 更新定价/窗口/enabled |
| DELETE | `/admin/models/:id` | 删除（有路由/用量引用时建议改为 enabled=false） |

注册请求：
```json
{
  "name": "qwen-72b",
  "provider": "qwen",
  "pricingInput": 0.001,
  "pricingOutput": 0.003,
  "contextWindow": 32768
}
```

### 3.4 后端 Backends

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/admin/backends` | 注册后端实例（自动创建 Route） |
| GET | `/admin/backends` | 列表 |
| PATCH | `/admin/backends/:id` | 更新权重/并发/状态 |
| DELETE | `/admin/backends/:id` | 删除 |
| GET | `/admin/backends/health` | 实时健康状态汇总 |

注册请求：
```json
{
  "modelId": "cuid...",
  "name": "vllm-node-01",
  "url": "http://10.0.0.11:8000",
  "protocol": "openai",
  "priority": 0,
  "weight": 1,
  "maxConcurrency": 10,
  "healthCheck": { "path": "/health", "intervalSec": 10 }
}
```

健康状态响应：
```json
{
  "data": [
    { "id": "cuid...", "name": "vllm-node-01", "status": "ONLINE", "lastCheckAt": "..." }
  ]
}
```

### 3.5 统计 Stats

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/admin/stats/overview` | 总览（用户数/key 数/总请求/总 token/总营收） |
| GET | `/admin/stats/usage` | 用量报表（按 modelId/日 聚合，支持时间范围） |

overview 响应示例：
```json
{
  "userCount": 12,
  "keyCount": 34,
  "totalRequests": 123456,
  "totalTokens": 987654321,
  "totalRevenue": 1234.567890,
  "todayRequests": 1000,
  "todayTokens": 1000000
}
```

usage 查询参数：`?from=2026-08-01&to=2026-08-19&modelId=&groupBy=day`

```json
{
  "data": [
    { "date": "2026-08-18", "modelId": "qwen-72b", "requests": 100, "promptTokens": 10000, "completionTokens": 5000, "cost": 12.345678 }
  ]
}
```

---

## 4. 限流响应示例

触发限流时返回 429，并带 `Retry-After` 头（秒）：

```json
{
  "error": {
    "message": "Rate limit exceeded: rpm",
    "type": "rate_limit_error",
    "param": null,
    "code": "rate_limit_exceeded"
  }
}
```
同时异步写一条 `RateLimitEvent`。
