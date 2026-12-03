# 02 — 数据模型

> 本文件是数据结构的**单一事实来源**。任何代码改动若涉及字段，必须先改这里再改 Prisma schema，保持同步。

## 1. 完整 Prisma Schema

文件位置：`prisma/schema.prisma`。以下为 v1 完整定义：

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "mysql"
  url      = env("DATABASE_URL")
}

// ============ 枚举 ============

enum UserStatus {
  ACTIVE
  DISABLED
}

enum KeyStatus {
  ACTIVE
  REVOKED
  EXPIRED
}

enum BackendProtocol {
  OPENAI     // OpenAI 兼容接口
  ANTHROPIC  // Anthropic /v1/messages
  NATIVE     // 原生透传（不做任何转换）
  GRPC       // gRPC
}

enum BackendStatus {
  ONLINE
  OFFLINE
  DEGRADED
}

enum TransactionType {
  RECHARGE   // 充值
  DEDUCT     // 扣费
  REFUND     // 退款
}

enum UsageStatus {
  SUCCESS
  ERROR
}

// ============ 用户/租户 ============

model User {
  id          String     @id @default(cuid())
  name        String
  email       String?    @unique
  role        String     @default("user") // "user" | "admin"
  status      UserStatus @default(ACTIVE)
  balance     Decimal    @default(0) @db.Decimal(18, 6) // 余额，精确到 1e-6
  quotaConfig Json?      // 用户级默认配额（key 未单独配置时继承），结构见 2.2
  createdAt   DateTime   @default(now())
  updatedAt   DateTime   @updatedAt

  apiKeys      ApiKey[]
  usageLogs    UsageLog[]
  transactions BillingTransaction[]

  @@map("users")
}

// ============ API Key ============

model ApiKey {
  id         String    @id @default(cuid())
  userId     String
  name       String    // 便于识别的名称
  keyHash    String    @unique // sha256(明文key)，hex 小写
  keyPrefix  String    // 明文 key 前 8 位，仅用于列表展示（如 "sk-ab12cd34"）
  status     KeyStatus @default(ACTIVE)
  expiresAt  DateTime?
  rateLimit  Json?     // 该 key 的限流配置，结构见 2.3；null 表示不限流
  modelScope Json?     // 允许访问的模型，结构见 2.4；null 或 ["*"] 表示全部
  lastUsedAt DateTime?
  createdAt  DateTime  @default(now())
  updatedAt  DateTime  @updatedAt

  user     User       @relation(fields: [userId], references: [id], onDelete: Cascade)
  usageLogs UsageLog[]

  @@index([userId])
  @@map("api_keys")
}

// ============ 模型（对外暴露） ============

model Model {
  id             String   @id @default(cuid())
  name           String   @unique // 对外模型名，如 "qwen-72b" / "gpt-4o-like"
  provider       String?  // 厂商/来源标签，仅展示
  pricingInput   Decimal  @default(0) @db.Decimal(18, 6) // 每 1K input token 价格
  pricingOutput  Decimal  @default(0) @db.Decimal(18, 6) // 每 1K output token 价格
  pricingRequest Decimal  @default(0) @db.Decimal(18, 6) // 每次请求固定费（通常 0）
  contextWindow  Int      @default(4096)
  enabled        Boolean  @default(true)
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  routes    Route[]
  usageLogs UsageLog[]

  @@map("models")
}

// ============ 后端推理实例 ============

model Backend {
  id             String          @id @default(cuid())
  modelId        String          // 所属模型
  name           String          // 实例名，如 "vllm-node-01"
  url            String          // 如 "http://10.0.0.11:8000"
  protocol       BackendProtocol @default(OPENAI)
  priority       Int             @default(0) // 越小越优先；优先组故障时降级到次优先组
  weight         Int             @default(1) // 同优先级内的加权轮询权重
  maxConcurrency Int             @default(10)
  status         BackendStatus   @default(ONLINE)
  healthCheck    Json?           // 健康检查配置，结构见 2.5；null 用全局默认
  createdAt      DateTime        @default(now())
  updatedAt      DateTime        @updatedAt

  model  Model   @relation(fields: [modelId], references: [id], onDelete: Cascade)
  routes Route[]

  @@index([modelId])
  @@map("backends")
}

// ============ 路由映射 ============

model Route {
  id        String   @id @default(cuid())
  modelId   String
  backendId String
  priority  Int      @default(0)
  weight    Int      @default(1)
  createdAt DateTime @default(now())

  model   Model   @relation(fields: [modelId], references: [id], onDelete: Cascade)
  backend Backend @relation(fields: [backendId], references: [id], onDelete: Cascade)

  @@unique([modelId, backendId])
  @@index([backendId])
  @@map("routes")
}

// ============ 用量明细 ============

model UsageLog {
  id               String      @id @default(cuid())
  apiKeyId         String?
  userId           String
  modelId          String?
  backendId        String?
  requestId        String      // 每次请求生成的唯一 ID，贯穿网关与后端
  promptTokens     Int         @default(0)
  completionTokens Int         @default(0)
  totalTokens      Int         @default(0)
  latencyMs        Int         @default(0)
  statusCode       Int         @default(200)
  cost             Decimal     @default(0) @db.Decimal(18, 6)
  status           UsageStatus @default(SUCCESS)
  createdAt        DateTime    @default(now())

  apiKey  ApiKey?  @relation(fields: [apiKeyId], references: [id], onDelete: SetNull)
  user    User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  model   Model?   @relation(fields: [modelId], references: [id], onDelete: SetNull)
  backend Backend? @relation(fields: [backendId], references: [id], onDelete: SetNull)

  @@index([userId, createdAt])
  @@index([apiKeyId, createdAt])
  @@index([modelId, createdAt])
  @@map("usage_logs")
}

// ============ 余额流水 ============

model BillingTransaction {
  id           String          @id @default(cuid())
  userId       String
  type         TransactionType
  amount       Decimal         @db.Decimal(18, 6) // 正=入账，负=扣费
  balanceAfter Decimal         @db.Decimal(18, 6) // 变动后的余额快照
  refType      String?         // "usage_log" | "manual_recharge" | "refund"
  refId        String?
  note         String?
  createdAt    DateTime        @default(now())

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId, createdAt])
  @@map("billing_transactions")
}

// ============ 限流事件（审计） ============

model RateLimitEvent {
  id        String   @id @default(cuid())
  apiKeyId  String?
  userId    String
  modelId   String?
  rule      String   // "qps" | "rpm" | "tpm" | "concurrency"
  limit     Int
  createdAt DateTime @default(now())

  @@index([userId, createdAt])
  @@map("rate_limit_events")
}
```

## 2. JSON 字段结构约定

> 所有 JSON 字段在 TypeScript 侧用 `packages/shared` 中定义的对应 interface 约束，读写时做运行时校验（zod）。

### 2.1 `User.quotaConfig`（用户级默认配额）

```json
{
  "qps": 10,
  "rpm": 600,
  "tpm": 1000000,
  "concurrency": 5
}
```
- 全部字段可选。当某个 ApiKey 的 `rateLimit` 未设置某维度时，继承用户该维度；两者都没有则该维度不限流。

### 2.2 `ApiKey.rateLimit`（Key 级限流）

```json
{
  "qps": 5,
  "rpm": 100,
  "tpm": 200000,
  "concurrency": 2
}
```
- 语义同上；优先级：Key 级 > 用户级 > 不限流。

### 2.3 `ApiKey.modelScope`（模型权限）

```json
["*"]
// 或
["qwen-72b", "qwen-14b", "embedding-*"]
```
- 支持精确名与 `*` 通配（仅尾部通配，如 `embedding-*`）。
- 校验逻辑见 `04-auth-routing.md` 3.2 节。

### 2.4 `Backend.healthCheck`（健康检查配置）

```json
{
  "path": "/health",
  "intervalSec": 10,
  "timeoutMs": 3000,
  "consecutiveFailures": 3,
  "consecutiveSuccesses": 2
}
```
- `consecutiveFailures`：连续失败 N 次后标记 OFFLINE（触发熔断）。
- `consecutiveSuccesses`：OFFLINE 后连续成功 N 次恢复 ONLINE。

## 3. 一致性约定

1. **余额是唯一权威**：扣费必须走原子 SQL（见 `05` 文档），任何地方不得在应用层读-改-写余额。
2. **金额单位**：所有金额用 `Decimal(18,6)`，人民币/美元口径由部署方自定；代码内用「分」或 Decimal 字符串运算，禁止浮点。
3. **key 只存哈希**：明文 key 仅在创建时返回一次，落库的是 `keyHash` 与 `keyPrefix`。
4. **UsageLog 是只追加表**：不做 UPDATE，仅 INSERT；对账靠 `BillingTransaction`。
5. **requestId**：由网关在入口生成（uuid v4），写入 `UsageLog.requestId`，并透传到后端请求头（`X-Request-Id`），用于全链路追踪。

## 4. 索引与性能说明

- `usage_logs` 是最高频写入表，已建 `(userId, createdAt)`、`(apiKeyId, createdAt)`、`(modelId, createdAt)` 复合索引支撑报表查询。
- 生产环境建议对 `usage_logs` 按时间分区或按月归档（见 `07` 里程碑 M8 备注），v1 可先不加。
- `api_keys.keyHash` 唯一索引保证 O(1) 定位。
- 计费查询避免在 `usage_logs` 上做大范围聚合实时计算，应预聚合到缓存或汇总表（v1 用简单聚合 + 分页即可，见 `05` 6 节）。

## 5. 迁移策略

- 使用 `prisma migrate` 管理 schema 版本。
- 每次改 schema：`pnpm --filter shared exec prisma migrate dev --name <描述>`，并把生成的 migration 文件纳入版本控制。
- 禁止手写 SQL 建表，除非是归档/分区 DDL。
