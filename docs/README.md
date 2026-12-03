# LLM Router 设计文档索引

本目录是「LLM Router — 算力集群路由网关」的完整设计规格，目标是让任何 AI 开发者（或人）**无需额外口述需求**，即可按照文档逐里程碑实现整个系统。

## 给 AI 开发者的使用说明

1. **实现顺序**：按 `07-config-deployment-plan.md` 中的里程碑 M1 → M8 依次实现，不要跳步。
2. **单一事实来源**：数据模型以 `02-data-model.md` 的 Prisma schema 为准；接口以 `03-api-spec.md` 为准；算法以 `05` / `06` 为准。冲突时以编号靠后的专项文档为准。
3. **每个里程碑的验收标准**见 `07` 文档末尾，实现完成后必须能通过对应验收。
4. **代码约定**（命名、目录、错误码、日志、测试）见 `07` 文档，必须遵守，保证后续维护一致性。

## 文档导航

| 文件 | 内容 | 何时读 |
|------|------|--------|
| `design/01-overview-and-architecture.md` | 项目定位、目标/非目标、技术栈、总体架构、数据流、目录结构 | 动手前必读 |
| `design/02-data-model.md` | 完整 Prisma schema、字段说明、索引、关系、JSON 结构 | 建库 / 写 ORM 时 |
| `design/03-api-spec.md` | 对外推理 API + 管理 API 的完整请求/响应/错误码规范 | 写接口时 |
| `design/04-auth-routing.md` | API Key 认证、访问控制、路由策略、健康检查、熔断 | M2 / M3 |
| `design/05-rate-limit-billing.md` | 限流算法、计量、计费、余额扣减、用量聚合 | M4 / M5 |
| `design/06-protocol-adapters.md` | OpenAI/Anthropic/原生/gRPC 适配器、协议转换、SSE 流式处理 | M3 / M6 |
| `design/07-config-deployment-plan.md` | 配置项、错误码、代码约定、测试、里程碑验收、部署 | 全程参考 |
| `design/08-ops-deployment-benchmark.md` | Docker Compose 部署、首次引导、压测工具与基线、用量归档 | M8 |

## 项目关键决策速览

- **技术栈**：Node.js 22 + TypeScript + Fastify + Prisma + MySQL 8 + Redis（可选降级）+ React 管理后台，pnpm workspace monorepo。
- **协议**：OpenAI API、Anthropic API、原生透传、gRPC 四种接入/转发。
- **计费**：Token 计费（按模型单价）+ 请求次数 + 余额/充值，支持 QPS/RPM/TPM/并发限流。
- **鉴权**：API Key（仅存 SHA-256 哈希），租户隔离，模型级权限。
