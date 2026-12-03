# 01 — 项目概述与总体架构

## 1. 项目定位

在算力集群（vLLM / SGLang / TGI / Triton 等推理服务）之上，构建一个类似 OpenRouter 的统一网关层：

- **对外**：暴露标准化的模型推理 API（OpenAI / Anthropic 格式），让任何现成 SDK / 客户端零改动接入。
- **对内**：统一调度多个后端推理实例，屏蔽协议差异，做认证、限流、计量、计费。

一句话：**一个 Key 走天下，集群内部透明路由，用量可控、可计费。**

## 2. 目标（Goal）与非目标（Non-Goal）

### 2.1 目标

- 支持 OpenAI API 格式、Anthropic API 格式、原生透传、gRPC 四种协议接入与转发。
- 基于 API Key 的认证与租户隔离，模型级访问控制。
- 多维度流量控制：QPS、RPM、TPM、并发数。
- Token 级计量与计费，余额/充值模式，原子扣减防超扣。
- 提供 Web 管理后台（Key、用户、模型、后端、报表）。
- 高可用：后端健康检查、故障转移、熔断。

### 2.2 非目标（v1 不做）

- 不做模型训练、微调调度。
- 不做多租户复杂的组织/角色（RBAC 仅到「管理员 / 普通用户」两级）。
- 不做支付渠道对接（充值由管理员手动入账）。
- 不做跨地域多机房路由（v1 单集群）。
- 不做流式响应的 token 级实时前端展示（仅统计）。

## 3. 术语表

| 术语 | 含义 |
|------|------|
| **租户/用户 (user)** | 一个计费与权限主体，持有余额，可拥有多个 API Key |
| **API Key** | 客户端鉴权凭证，只存哈希，归属某个 user |
| **模型 (model)** | 对外暴露的模型名，有定价、上下文窗口，映射到一个或多个后端 |
| **后端 (backend)** | 一个实际的推理实例（vLLM 等），有 URL、协议、权重 |
| **路由 (route)** | 模型 ↔ 后端 的映射关系，含优先级与权重 |
| **用量日志 (usage_log)** | 一次请求的 token 统计与费用明细 |
| **账单流水 (billing_transaction)** | 用户余额变动记录（充值/扣费） |

## 4. 技术栈

| 层 | 选型 | 版本要求 | 说明 |
|----|------|---------|------|
| 运行时 | Node.js | 22.x LTS | 环境已具备 |
| 语言 | TypeScript | 5.x | 全项目严格模式 `strict: true` |
| 网关框架 | Fastify | 5.x | 高性能、插件化、原生流式 |
| ORM | Prisma | 6.x | 类型安全、迁移 |
| 数据库 | MySQL | 8.0+ | 元数据 + 账单 |
| 缓存/限流 | Redis | 7.x（可选） | 分布式计数；未部署时降级为进程内内存实现 |
| 流式 | 原生 HTTP + SSE | — | 解析 `text/event-stream` |
| gRPC | @grpc/grpc-js | 1.x | 内部高吞吐 |
| 管理后台 | React + Vite + Ant Design | React 18 | 管理 UI |
| 包管理 | pnpm | 9.x | workspace monorepo |
| 测试 | Vitest + Supertest | — | 单测 + 集成 |
| 容器 | Docker / Docker Compose | — | 部署 |

> 说明：Redis 在 v1 是「可选」——单机运行时限流用进程内内存实现（`MemoryRateLimiter`），部署 Redis 后切换为 `RedisRateLimiter`。两者实现同一接口，见 `05-rate-limit-billing.md`。

## 5. 总体架构

```mermaid
flowchart TD
    subgraph Client["客户端"]
        A1[OpenAI SDK]
        A2[Claude SDK]
        A3[curl / 自研]
    end

    subgraph GW["LLM Router 网关 (Fastify, Node.js)"]
        B1[认证层<br/>API Key 校验 + 模型权限] --> B2[限流层<br/>QPS/RPM/TPM/并发]
        B2 --> B3[路由层<br/>模型→后端 加权轮询/最少连接/故障转移]
        B3 --> B4[协议适配层<br/>openai/anthropic/native/grpc]
        B4 --> B5[计量计费层<br/>token 统计 + 异步扣费]
    end

    subgraph BE["算力集群后端"]
        C1[vLLM 节点]
        C2[SGLang 节点]
        C3[TGI 节点]
    end

    subgraph Data["存储"]
        D1[(MySQL<br/>元数据/账单)]
        D2[(Redis<br/>限流/缓存, 可选)]
    end

    subgraph Admin["管理后台"]
        E1[Admin API]
        E2[Web UI - React]
    end

    A1 & A2 & A3 -->|HTTPS / gRPC| GW
    B3 & B4 -->|内部协议| C1 & C2 & C3
    B1 & B2 & B3 & B5 --> D1
    B2 --> D2
    E1 --> D1
    E2 --> E1
```

## 6. 请求数据流（时序）

```mermaid
sequenceDiagram
    participant C as 客户端
    participant GW as 网关
    participant R as Redis(限流/缓存)
    participant DB as MySQL
    participant BE as 后端推理实例

    C->>GW: POST /v1/chat/completions (Bearer key)
    GW->>R: 查 key 缓存 (sha256)
    R-->>GW: miss
    GW->>DB: 查 api_key + user + 权限
    DB-->>GW: 返回 key 元数据
    GW->>R: 回填缓存 (TTL 60s)
    GW->>GW: 校验状态/过期/模型权限
    GW->>R: 限流检查 (QPS/RPM/并发)
    alt 超限
        GW-->>C: 429 Retry-After
    else 通过
        GW->>DB: 查模型→后端路由
        GW->>BE: 转发请求 (协议适配)
        BE-->>GW: 响应 (含流式 SSE / usage)
        GW-->>C: 转发响应 (兼容格式)
        GW->>DB: 异步写 usage_log + 原子扣减余额
    end
```

## 7. 目录结构（monorepo）

```
llmrouter/
├── packages/
│   ├── gateway/                  # 网关服务（核心）
│   │   ├── src/
│   │   │   ├── server.ts         # Fastify 启动入口
│   │   │   ├── config.ts         # 配置加载与校验
│   │   │   ├── plugins/
│   │   │   │   ├── auth.ts       # 认证中间件 (Fastify preHandler hook)
│   │   │   │   └── context.ts    # 请求上下文装饰
│   │   │   ├── auth/
│   │   │   │   ├── apiKey.ts     # key 生成/哈希/校验
│   │   │   │   ├── cache.ts      # key 缓存 (内存/Redis)
│   │   │   │   └── permission.ts # 模型权限判断
│   │   │   ├── ratelimit/
│   │   │   │   ├── types.ts      # RateLimiter 接口定义
│   │   │   │   ├── memory.ts     # 进程内实现
│   │   │   │   ├── redis.ts      # Redis 实现 (Lua)
│   │   │   │   └── tokenBucket.ts
│   │   │   ├── router/
│   │   │   │   ├── select.ts     # 路由选择策略
│   │   │   │   ├── health.ts     # 健康检查
│   │   │   │   └── circuit.ts    # 熔断器
│   │   │   ├── protocols/
│   │   │   │   ├── adapter.ts    # ProtocolAdapter 接口
│   │   │   │   ├── openai.ts     # OpenAI 适配器
│   │   │   │   ├── anthropic.ts  # Anthropic 适配器
│   │   │   │   ├── native.ts     # 原生透传适配器
│   │   │   │   ├── grpc.ts       # gRPC 适配器
│   │   │   │   └── sse.ts        # SSE 流式解析/转发工具
│   │   │   ├── metering/
│   │   │   │   ├── tokenCounter.ts # usage 提取 + 估算
│   │   │   │   └── billing.ts      # 计费 + 原子扣减
│   │   │   ├── routes/
│   │   │   │   ├── inference.ts  # /v1/* 推理路由
│   │   │   │   └── models.ts     # /v1/models
│   │   │   └── errors.ts         # 统一错误与错误码
│   │   └── proto/                # gRPC proto 定义
│   │       └── router.proto
│   ├── admin/                    # 管理端
│   │   ├── server/               # 管理 API (Fastify)
│   │   │   └── src/routes/
│   │   │       ├── users.ts
│   │   │       ├── keys.ts
│   │   │       ├── models.ts
│   │   │       ├── backends.ts
│   │   │       └── stats.ts
│   │   └── web/                  # React 管理后台
│   │       └── src/
│   └── shared/                   # 共享
│       ├── src/
│       │   ├── types/            # 共享 TS 类型
│       │   ├── errors.ts         # 错误码常量
│       │   └── logger.ts         # 结构化日志 (pino)
│       └── prisma/               # Prisma client 单例
├── prisma/
│   ├── schema.prisma             # 数据模型（单一事实来源）
│   └── migrations/
├── docker-compose.yml
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── README.md
```

## 8. 关键约定

- `packages/shared` 中的 Prisma client 是**全项目唯一**的数据库访问入口，gateway 与 admin 都从这里 import，禁止各自 new PrismaClient。
- 网关对外推理接口在 `packages/gateway`；管理 API 在 `packages/admin/server`。两者可独立部署，也可合并为一个进程（由 `config.ts` 的 `FEATURES` 开关控制）。
- 所有错误统一走 `errors.ts` 的工厂函数，返回 OpenAI 兼容错误结构（见 `07` 文档错误码章节）。
