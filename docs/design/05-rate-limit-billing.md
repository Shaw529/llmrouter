# 05 — 限流、计量与计费

## 1. 限流维度与配置解析

四个维度，最终生效值按优先级 **Key 级 > 用户级 > 不限流** 合并：

| 维度 | 含义 | 窗口 | 实现 |
|------|------|------|------|
| `qps` | 每秒请求数 | 1s 固定窗口计数 | 计数 + INCR |
| `rpm` | 每分钟请求数 | 60s 固定窗口计数 | 计数 + INCR |
| `tpm` | 每分钟 token 数 | 60s 固定窗口计数（token 维度） | 后置回填计数 |
| `concurrency` | 并发请求数 | 瞬时 | 信号量 |

```ts
type LimitRules = {
  qps?: number; rpm?: number; tpm?: number; concurrency?: number;
};

export function resolveRateLimit(key: ApiKeyWithUser): LimitRules {
  const k = key.rateLimit ?? {};
  const u = key.user.quotaConfig ?? {};
  return {
    qps: k.qps ?? u.qps ?? Infinity,
    rpm: k.rpm ?? u.rpm ?? Infinity,
    tpm: k.tpm ?? u.tpm ?? Infinity,
    concurrency: k.concurrency ?? u.concurrency ?? Infinity,
  };
}
```

## 2. 限流器接口

```ts
export interface RateLimiter {
  // 请求前检查 qps/rpm（固定窗口计数）；通过则计数 +1，返回 retryAfterSec
  checkRequest(scope: string, limit: number, windowSec: number): Promise<{ allowed: boolean; retryAfterSec: number }>;
  // 请求前检查 tpm 当前累计是否已超
  checkTokens(scope: string, limit: number): Promise<{ allowed: boolean; retryAfterSec: number }>;
  // 请求完成后回填 token 数
  recordTokens(scope: string, tokens: number, windowSec: number): Promise<void>;
  // 并发槽（进程内即可）
  acquireConcurrency(scope: string, limit: number): boolean;
  releaseConcurrency(scope: string): void;
}
```

- `scope` = `${apiKeyId}`（限流按 key 计，而非全局）。
- `retryAfterSec` 取该窗口剩余秒数。

## 3. 算法实现

### 3.1 固定窗口计数（qps / rpm / tpm）

**Redis 实现**（Lua 保证 INCR + EXPIRE 原子）：

```lua
-- KEYS[1]=rl:<scope>:<windowSec>  ARGV[1]=limit  ARGV[2]=windowSec
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[2])
end
if tonumber(ARGV[1]) >= 0 and current > tonumber(ARGV[1]) then
  return 0
end
return 1
```

**内存实现**（无 Redis 时）：

```ts
class MemoryRateLimiter implements RateLimiter {
  private counters = new Map<string, { count: number; resetAt: number }>();
  async checkRequest(scope, limit, windowSec) {
    if (limit === Infinity) return { allowed: true, retryAfterSec: 0 };
    const now = Date.now();
    let c = this.counters.get(`${scope}:${windowSec}`);
    if (!c || now >= c.resetAt) { c = { count: 0, resetAt: now + windowSec * 1000 }; this.counters.set(`${scope}:${windowSec}`, c); }
    if (c.count >= limit) return { allowed: false, retryAfterSec: Math.ceil((c.resetAt - now) / 1000) };
    c.count++;
    return { allowed: true, retryAfterSec: 0 };
  }
  // recordTokens 同理，累加 token 计数
}
```

### 3.2 TPM 后置限流

TPM 无法在请求前知道 token 数，故分两步：

1. **请求前**：`checkTokens` 判断当前 60s 窗口已累计 token 是否 `>= tpm`，是则拒绝（代表上一轮已打满）。
2. **请求完成后**：`recordTokens(scope, totalTokens, 60)` 回填实际消耗。

> 说明：TPM 是「软上限」，允许单次请求超过剩余额度，仅在下一次请求前拦截。

### 3.3 并发信号量

```ts
private inFlight = new Map<string, number>();
acquireConcurrency(scope, limit) {
  const cur = this.inFlight.get(scope) ?? 0;
  if (cur >= limit) return false;
  this.inFlight.set(scope, cur + 1);
  return true;
}
releaseConcurrency(scope) {
  const cur = this.inFlight.get(scope) ?? 0;
  if (cur > 0) this.inFlight.set(scope, cur - 1);
}
```
- 与后端 `maxConcurrency`（路由层）是两个独立概念：key 级并发限制请求方，后端并发限制资源方。

## 4. 限流执行顺序与响应

```
认证 → 模型权限 → 并发槽 → qps → rpm → tpm(检查) → 转发 → 完成后 recordTokens
```

任一不通过：返回 429 + `Retry-After`，并异步写 `RateLimitEvent`（rule + limit）。

## 5. 计费

### 5.1 定价公式

```
cost = promptTokens / 1000 * pricingInput
     + completionTokens / 1000 * pricingOutput
     + pricingRequest
```

- 金额用 `Decimal` 精确运算（decimal.js 或 Prisma Decimal），**禁止浮点**。

```ts
import { Prisma } from '@prisma/client';
export function calcCost(prompt: number, completion: number, m: Model): Prisma.Decimal {
  const pi = new Prisma.Decimal(m.pricingInput);
  const po = new Prisma.Decimal(m.pricingOutput);
  const pr = new Prisma.Decimal(m.pricingRequest);
  return pi.mul(prompt).div(1000)
    .add(po.mul(completion).div(1000))
    .add(pr);
}
```

### 5.2 Token 提取

- **非流式**：优先读响应 body `usage.prompt_tokens` / `usage.completion_tokens`（OpenAI）或 `usage.input_tokens` / `usage.output_tokens`（Anthropic）。
- **流式**：
  - OpenAI：请求带 `stream_options: { include_usage: true }`，最后一个 chunk 含 `usage`；否则累加增量并 fallback 估算。
  - 解析 SSE 时维护计数器，见 `06` 文档。
- **后端不返回 usage**：用估算器（字符数 / 4 的近似，或集成 tiktoken）`estimateTokens(text)`。

### 5.3 原子扣减（防超扣）

```ts
async function deduct(userId: string, cost: Prisma.Decimal) {
  const res = await prisma.$executeRaw`
    UPDATE users SET balance = balance - ${cost}
    WHERE id = ${userId} AND balance >= ${cost}
  `;
  return res === 1; // true=扣款成功，false=余额不足
}
```

- **绝不**在应用层 `读余额 → 判断 → 写余额`，会有竞态。
- 扣款成功后写入 `BillingTransaction(type=DEDUCT, amount=-cost, balanceAfter=新余额)`；新余额通过紧随其后的 `SELECT balance` 获取。

### 5.4 计费主流程（异步，不阻塞响应）

```ts
// metering/billing.ts
export async function settleUsage(ctx: Ctx, meta: {
  promptTokens: number; completionTokens: number;
  latencyMs: number; statusCode: number; status: 'SUCCESS' | 'ERROR';
}) {
  const model = ctx.model;
  const cost = calcCost(meta.promptTokens, meta.completionTokens, model);

  await prisma.usageLog.create({ data: { ...ctx.ids, ...meta, cost } });

  if (meta.status === 'ERROR' || cost <= 0) return; // 失败或免费不计费

  const ok = await deduct(ctx.userId, cost);
  if (!ok) {
    // 余额不足：记录告警，可选标记用户禁用
    await logWarning('deduct_failed', ctx.userId, cost);
  } else {
    await prisma.billingTransaction.create({
      data: { userId: ctx.userId, type: 'DEDUCT', amount: cost.negated(), balanceAfter: await getBalance(ctx.userId), refType: 'usage_log', refId: usageLogId },
    });
  }
}
```

- 计费放在请求响应完成之后（`reply.onResponse` 或流结束回调），**不阻塞**客户端。
- 异步失败需有重试/兜底：v1 用简单的 try/catch + 错误日志 + 待补扣队列（可选）。

### 5.5 余额预检（可选开关）

- 配置 `PRE_CHECK_BALANCE=true` 时：非流式请求在转发前，用 `max_tokens` 估算最大成本，若 `balance < 估算成本` 直接返回 429 `insufficient_balance`，避免「先消费后欠费」。
- 流式请求默认跳过预检（token 数未知），仅事后扣费。

### 5.6 充值

```ts
async function recharge(userId: string, amount: Prisma.Decimal, note?: string) {
  await prisma.$executeRaw`UPDATE users SET balance = balance + ${amount} WHERE id = ${userId}`;
  await prisma.billingTransaction.create({
    data: { userId, type: 'RECHARGE', amount, balanceAfter: await getBalance(userId), refType: 'manual_recharge', note },
  });
}
```

## 6. 用量聚合与报表

- **overview 总览**：v1 用 `SELECT COUNT(*)` / `SUM()` 直接查 `usage_logs`（数据量小时可行）。字段见 `03` 文档 3.5 节。
- **usage 报表**：按 `DATE(createdAt)` + `modelId` 分组聚合：

```sql
SELECT DATE(created_at) AS date, model_id,
       COUNT(*) AS requests,
       SUM(prompt_tokens) AS promptTokens,
       SUM(completion_tokens) AS completionTokens,
       SUM(cost) AS cost
FROM usage_logs
WHERE created_at BETWEEN ? AND ? AND model_id = ?
GROUP BY DATE(created_at), model_id
ORDER BY date DESC;
```

- 数据量增长后，建议引入按小时/天的预聚合汇总表（v2），v1 不做。

## 7. 边界与安全

- `limit === Infinity` 表示该维度不限流，跳过计数。
- 限流 key 过期清理：固定窗口靠 EXPIRE（Redis）或 resetAt（内存）自然过期。
- 计费幂等：`usage_logs` 以 `requestId` 为业务唯一，重复结算时先按 `requestId` 查重，避免重试导致重复扣费。
