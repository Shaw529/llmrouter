# 04 — 认证、访问控制与路由

## 1. API Key 设计

### 1.1 格式

```
sk-llmr-<32字节随机数，base64url 编码，去掉 '='>
```

示例：`sk-llmr-9fZ3xKpQ2mNv7RwT8sLhYbVc4dE5fG6j`

生成（Node.js）：

```ts
import { randomBytes, createHash } from 'node:crypto';

export function generateApiKey(): { plaintext: string; hash: string; prefix: string } {
  const plaintext = 'sk-llmr-' + randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(plaintext).digest('hex');
  const prefix = plaintext.slice(0, 8);
  return { plaintext, hash, prefix };
}
```

- **落库仅存 `hash` 与 `prefix`**，明文只在创建响应中返回一次。
- 校验时对请求中的 key 重新做 sha256，与 `keyHash` 比对（恒定时间比较可选，hash 已够）。

### 1.2 缓存

- key 元数据（含所属 user 信息）缓存 60s，避免每次请求打 DB。
- 缓存结构：`key:<hash>` → JSON（apiKey + user 摘要）。
- **吊销 / 删除 key 时必须主动失效缓存**（`cache.del('key:<hash>')`）。
- 无 Redis 时退化为 `Map` + TTL（进程内，单机场景可接受）。

## 2. 认证流程

Fastify 以 `preHandler` hook 实现，注入到所有 `/v1/*` 路由。

```ts
// plugins/auth.ts 核心伪代码
async function authenticate(req, reply) {
  const auth = req.headers['authorization'] ?? '';
  if (!auth.startsWith('Bearer ')) {
    throw errors.invalidApiKey();
  }

  const key = auth.slice(7);
  const keyHash = sha256(key);
  const meta = await keyCache.get(keyHash) ?? await loadAndCache(keyHash);

  if (!meta) throw errors.invalidApiKey();
  if (meta.key.status === 'REVOKED') throw errors.revokedApiKey();
  if (meta.key.expiresAt && new Date(meta.key.expiresAt) < new Date()) throw errors.expiredApiKey();
  if (meta.user.status === 'DISABLED') throw errors.userDisabled();

  // 挂载到请求上下文
  req.ctx = {
    userId: meta.key.userId,
    apiKeyId: meta.key.id,
    requestId: req.headers['x-request-id'] ?? randomUUID(),
    rateLimit: resolveRateLimit(meta),     // 见 05 文档：Key 级 > 用户级
    modelScope: meta.key.modelScope ?? ['*'],
    role: meta.user.role,
  };
  reply.header('X-Request-Id', req.ctx.requestId);
}
```

> 所有错误通过 `errors.ts` 工厂抛出，由全局 error handler 转为 3 文档中的标准错误结构。

## 3. 访问控制（模型权限）

### 3.1 匹配规则

`modelScope` 语义：
- `null` 或 `["*"]`：允许所有模型。
- 具体数组：仅允许列出的模型。支持**尾部通配** `prefix-*`。

```ts
export function canAccess(modelScope: string[] | null, modelName: string): boolean {
  if (!modelScope || modelScope.length === 0) return true;
  return modelScope.some((scope) => {
    if (scope === '*') return true;
    if (scope.endsWith('*')) return modelName.startsWith(scope.slice(0, -1));
    return scope === modelName;
  });
}
```

### 3.2 执行位置

在认证通过后、限流之前执行。不通过 → 403 `no_model_permission`。

## 4. 路由（模型 → 后端选择）

### 4.1 选择流程

```ts
// router/select.ts
async function selectBackend(modelName: string, ctx): Promise<Backend> {
  // 1. 查 Model
  const model = await db.model.findUnique({ where: { name: modelName } });
  if (!model || !model.enabled) throw errors.modelNotFound();

  // 2. 查候选后端（联表 Route）
  const backends = await db.backend.findMany({
    where: { modelId: model.id, status: { not: 'OFFLINE' } },
  });

  // 3. 过滤熔断中的后端
  const available = backends.filter((b) => !circuitBreaker.isOpen(b.id));

  if (available.length === 0) throw errors.backendUnavailable();

  // 4. 按 priority 分组，选最小 priority 组
  const groups = groupBy(available, 'priority');
  const minPriority = Math.min(...groups.keys());
  const candidates = groups.get(minPriority) ?? [];

  // 5. 组内按策略选择（默认加权轮询）
  const selected = strategy.pick(candidates);

  // 6. 并发检查（信号量），超出 maxConcurrency 则换下一个候选
  return acquireConcurrencySlot(selected, candidates, ctx);
}
```

### 4.2 加权轮询（Smooth Weighted Round-Robin，Nginx 风格）

```ts
// 每个后端维护 (weight, currentWeight)
class SmoothWRR {
  private nodes: { backend: Backend; weight: number; current: number }[];

  pick(): Backend {
    let total = 0, best: Node | null = null;
    for (const n of this.nodes) {
      n.current += n.weight;
      total += n.weight;
      if (!best || n.current > best.current) best = n;
    }
    best.current -= total;
    return best.backend;
  }
}
```
- `weight` 来自 Backend（或 Route）的 `weight` 字段。
- 权重为 0 的后端不参与选择（临时摘流）。

### 4.3 最少连接

```ts
pick(candidates) {
  // 选当前并发数 / maxConcurrency 比值最小者
  return candidates.reduce((a, b) =>
    load(b) < load(a) ? b : a,
  );
  // load = inFlight[b.id] / b.maxConcurrency
}
```

### 4.4 并发控制

- 进程内维护 `Map<backendId, inFlightCount>`（单机）。
- 选中后端后 `inFlight++`，请求结束（成功或失败）`inFlight--`（`try/finally`）。
- 若首选后端已达 `maxConcurrency`，按同一策略取下一个未满候选；全部满则返回 429 `rate_limit_exceeded`（并发维度）。

### 4.5 故障转移

```ts
const MAX_RETRIES = 2; // 总计最多尝试 3 个后端
for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
  const backend = selectBackend(modelName, ctx, exclude: failedIds);
  try {
    return await forwardTo(backend, req);
  } catch (e) {
    if (isRetryable(e) && attempt < MAX_RETRIES) { failedIds.add(backend.id); continue; }
    throw e;
  }
}
```
- 可重试错误：连接失败、超时、5xx、后端 OFFLINE。
- 不可重试：4xx（请求本身错误）、余额不足、限流。

## 5. 健康检查与熔断

### 5.1 健康检查调度器

- 启动时加载所有 Backend，每 `intervalSec` 秒对每个执行一次 `GET {url}{healthCheck.path}`。
- 超时 `timeoutMs`；非 2xx 视为失败。

### 5.2 状态机

```
           连续失败 >= consecutiveFailures
ONLINE ──────────────────────────────────────▶ OFFLINE (熔断打开)
  ▲                                              │
  │                                              │ 每隔 intervalSec 仍探测
  │  连续成功 >= consecutiveSuccesses            ▼
  └────────────────────────────────────── (半开: 探测成功计数)
```

```ts
// health.ts 维护内存状态 + 异步落库
type HealthState = { consecutiveFailures: number; consecutiveSuccesses: number; status: BackendStatus };

async function check(backend) {
  const ok = await probe(backend);
  const s = states.get(backend.id);
  if (ok) {
    s.consecutiveFailures = 0;
    s.consecutiveSuccesses++;
    if (s.status !== 'ONLINE' && s.consecutiveSuccesses >= backend.healthCheck.consecutiveSuccesses) {
      s.status = 'ONLINE';
      await db.backend.update({ where: { id: backend.id }, data: { status: 'ONLINE' } });
    }
  } else {
    s.consecutiveSuccesses = 0;
    s.consecutiveFailures++;
    if (s.status === 'ONLINE' && s.consecutiveFailures >= backend.healthCheck.consecutiveFailures) {
      s.status = 'OFFLINE';
      await db.backend.update({ where: { id: backend.id }, data: { status: 'OFFLINE' } });
    }
  }
}
```

### 5.3 熔断器（circuit.ts）

- `isOpen(id)`：返回该后端当前是否应被排除（`status === 'OFFLINE'` 或内存熔断标记）。
- 熔断与健康检查共用 BackendStatus，避免两套状态。
- 可选增强：请求失败也触发失败计数（不只是定时探测），v1 先用定时探测即可。

## 6. 依赖注入与可测试性

- `authenticate`、`selectBackend`、`health.check` 均为纯函数 + 注入的 `db` / `cache` / `strategy`，方便单测（mock Prisma client）。
- 路由策略通过接口 `RoutingStrategy` 抽象：

```ts
export interface RoutingStrategy {
  pick(candidates: Backend[]): Backend;
}
// 实现：WeightedRoundRobin、LeastConnections
```
