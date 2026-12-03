# 07 — 配置、代码约定、测试、里程碑与部署

## 1. 配置项（环境变量）

统一由 `config.ts`（`@llmrouter/shared` 导出 `loadConfig()`）加载并做 zod 校验，启动时校验失败立即退出。

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `DATABASE_URL` | — | Prisma MySQL 连接串，必填 |
| `REDIS_URL` | 空 | Redis 连接串；为空则限流/缓存退化为内存实现 |
| `HOST` | `0.0.0.0` | 网关监听地址 |
| `PORT` | `8080` | 网关端口 |
| `ADMIN_PORT` | `8081` | 管理 API 端口（合并部署时忽略） |
| `LOG_LEVEL` | `info` | pino 日志级别 |
| `FEATURES` | `gateway,admin` | 逗号分隔：`gateway` 推理、`admin` 管理 API |
| `PRE_CHECK_BALANCE` | `false` | 是否启用余额预检（见 05 5.5） |
| `BACKEND_API_KEY` | 空 | 转发到后端时附加的鉴权头（如 `Authorization: Bearer x`） |
| `HEALTH_INTERVAL_SEC` | `10` | 健康检查默认间隔 |
| `HEALTH_TIMEOUT_MS` | `3000` | 健康检查默认超时 |
| `HEALTH_FAILURES` | `3` | 默认连续失败阈值 |
| `HEALTH_SUCCESSES` | `2` | 默认连续成功恢复阈值 |
| `KEY_CACHE_TTL_SEC` | `60` | key 元数据缓存 TTL |
| `MAX_RETRIES` | `2` | 路由故障转移重试次数 |

## 2. 代码约定

### 2.1 TypeScript

- 全项目 `"strict": true`，禁止 `any`（除非显式 `eslint-disable` 并说明理由）。
- 类型共享放 `@llmrouter/shared`，业务包通过 workspace 引用。
- 所有外部输入（请求体、JSON 配置字段）用 zod 校验，不信任运行时数据。

### 2.2 命名

- 文件：`camelCase.ts`（工具/模块）、`kebab-case` 用于目录。
- 接口/类型：`PascalCase`；变量/函数：`camelCase`；常量：`UPPER_SNAKE_CASE`。
- 数据库字段：`camelCase`（Prisma 自动映射到 snake_case 表列）。

### 2.3 错误处理

- 全部通过 `errors.ts` 工厂抛出自定义 `AppError`（含 `status` / `code` / `type`）。
- Fastify 全局 error handler 统一捕获 `AppError`，按 `03` 文档格式化返回。
- 未知异常兜底为 `500 internal_error`，并记录完整堆栈日志（不泄露给客户端）。

```ts
// shared/src/errors.ts
export class AppError extends Error {
  constructor(public status: number, public code: string, public type: string, message: string) {
    super(message);
  }
}
export const errors = {
  invalidApiKey: () => new AppError(401, 'invalid_api_key', 'invalid_request_error', 'Invalid API key'),
  insufficientBalance: () => new AppError(429, 'insufficient_balance', 'billing_error', 'Insufficient balance'),
  // ...
};
```

### 2.4 日志

- 用 pino 结构化日志，字段用 snake_case（便于检索）。
- 每条请求日志至少含 `request_id`、`user_id`、`api_key_id`、`model`、`latency_ms`、`status_code`、`prompt_tokens`、`completion_tokens`。
- **禁止打印 API key 明文、完整请求/响应 body**；必要时脱敏后记录。

### 2.5 依赖注入与分层

- `db`（Prisma client）、`cache`、`rateLimiter`、`routingStrategy` 均为可注入单例，从 `packages/shared` 获取或由 config 决定实现。
- 业务函数不直接 `new PrismaClient()`，统一 `import { prisma } from '@llmrouter/shared/prisma'`。

## 3. 测试策略

| 层 | 工具 | 覆盖重点 |
|----|------|----------|
| 单元测试 | Vitest | 认证匹配、权限通配、加权轮询、计费计算、限流算法（内存实现）、SSE 解析 |
| 集成测试 | Vitest + Supertest | 端到端：mock 后端 → 网关 → 断言认证/限流/计费/流式 |
| 契约测试 | — | OpenAI / Anthropic 请求-响应格式比对 |

- 集成测试用内存限流器 + 独立测试库（`DATABASE_URL` 指向测试 MySQL）。
- mock 后端：测试内起一个 Fastify 服务模拟 vLLM（返回固定 SSE / usage）。
- 关键用例（必须覆盖）：
  1. 无 key / 错误 key → 401。
  2. key 吊销 → 401。
  3. 无模型权限 → 403。
  4. qps 超限 → 429 + Retry-After。
  5. 余额不足（预检开）→ 429 insufficient_balance。
  6. 正常请求 → 正确扣费 + usage_log + billing_transaction 写入。
  7. 流式请求 → usage 正确累加。
  8. 后端宕机 → 故障转移到备用后端。

## 4. 里程碑与验收标准

### M1 — 项目骨架
- pnpm workspace + tsconfig + Prisma schema + `prisma migrate` 建表成功。
- `loadConfig()` 加载并校验环境变量。
- 空网关可启动（`/healthz` 返回 200）。

**验收**：`pnpm dev` 启动无报错；`GET /healthz` 返回 `{"status":"ok"}`。

### M2 — 认证 + 模型/后端管理 CRUD
- `POST /admin/users`、`/admin/keys` 可创建并返回明文 key。
- 认证中间件生效：无 key 401、错误 key 401、吊销 401。
- `GET /v1/models` 返回启用模型列表。

**验收**：curl 无 key → 401；带正确 key → 通过；管理接口非 admin → 403。

### M3 — OpenAI 透传路由 + 健康检查
- 注册 model + backend（openai 协议）后，`POST /v1/chat/completions` 可透传并返回正确响应。
- 加权轮询生效；后端 OFFLINE 自动摘除；故障转移可用。

**验收**：起两个 mock 后端，交替命中；杀掉一个后请求不失败。

### M4 — 限流
- 四维度限流（qps/rpm/tpm/concurrency）生效，内存 + Redis 双实现。

**验收**：配 qps=1，连续请求第二次返回 429 且带 Retry-After。

### M5 — 计量与计费
- usage 提取、cost 计算、原子扣减、余额流水、充值、usage 报表接口。

**验收**：请求后查询 `usage_logs` 与 `billing_transactions` 数据正确；并发扣费不出现余额为负（超出部分被原子拦截）。

### M6 — Anthropic 协议 + gRPC + 流式计费
- `/v1/messages` 可用；OpenAI↔Anthropic 转换可用；gRPC 适配器可用；流式 usage 累加准确。

**验收**：用 Claude SDK 走 `/v1/messages` 成功；流式请求计费 token 数与非流式一致。

### M7 — 管理后台
- React 后台完成用户/Key/模型/后端/报表五个页面。

**验收**：能在 UI 上创建 key、充值、查看用量报表。

### M8 — 压测与部署
- Docker Compose 一键起 mysql + redis + 网关 + 后台。
- 压测（如 `autocannon` / `k6`）确认单机吞吐与限流正确性。
- 可选：`usage_logs` 按月归档方案落地。

**验收**：`docker compose up` 后全链路可用；压测报告达标。

## 5. Docker Compose（目标形态）

```yaml
services:
  mysql:
    image: mysql:8.0
    environment:
      MYSQL_ROOT_PASSWORD: root
      MYSQL_DATABASE: llmrouter
    ports: ["3306:3306"]
    volumes: ["mysql_data:/var/lib/mysql"]

  redis:
    image: redis:7-alpine
    ports: ["6379:6379"]

  gateway:
    build: ./packages/gateway
    environment:
      DATABASE_URL: "mysql://root:root@mysql:3306/llmrouter"
      REDIS_URL: "redis://redis:6379"
      PORT: "8080"
    depends_on: [mysql, redis]
    ports: ["8080:8080"]

  admin:
    build: ./packages/admin
    environment:
      DATABASE_URL: "mysql://root:root@mysql:3306/llmrouter"
    depends_on: [mysql]
    ports: ["8081:8081"]

volumes:
  mysql_data:
```

## 6. 安全清单

- [ ] API key 只存 SHA-256 哈希，明文仅创建时返回一次。
- [ ] 余额扣减走原子 `UPDATE ... WHERE balance >= cost`。
- [ ] 所有请求体经 zod 校验，防止注入/超大 payload（设置 body 大小上限，如 10MB）。
- [ ] 日志脱敏：不打印 key 明文与完整 prompt/completion。
- [ ] 管理接口强制 admin 身份 + 建议内网/独立端口暴露。
- [ ] `requestId` 全链路透传，便于审计与排障。
- [ ] 后端 URL 仅允许 http/https（SSRF 防护：校验协议与主机白名单可选）。
