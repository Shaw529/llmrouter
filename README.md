# LLM Router

多协议、多后端的 LLM 统一网关与运营后台：对外暴露统一的 OpenAI / Anthropic 接口，按优先级与权重路由到多个后端，内置鉴权、限流、计费、用量统计与健康检查。

## 功能特性

- **协议适配**：后端支持 OpenAI / Anthropic / Native / gRPC；入站支持 OpenAI 与 Anthropic 两种协议（含流式 SSE 双向转换）。
- **路由与高可用**：按 `priority` 分组 + 平滑加权轮询（WRR）+ 并发上限；后端失败自动故障转移（含流式请求）。
- **鉴权与限流**：API Key（sha256 存储 + 缓存）、`qps / rpm / tpm / concurrency`，支持内存或 Redis。
- **计费与用量**：预付费余额、充值流水、按 Token 计费、`usage_log` 幂等结算。
- **健康检查**：定时探测 + 连续失败熔断 / 恢复。
- **运营后台**：用户 / API Key / 模型 / 后端管理，用量汇总与额度进度，JWT + 图形验证码登录。

## 目录结构

```
packages/
  gateway/   网关服务（Fastify）：协议适配、路由、限流、计费
  admin/     管理 API（Fastify）：用户/Key/模型/后端/统计、登录
  web/       管理后台前端（React + Ant Design + Vite）
  shared/    共享库：Prisma、配置、计费、加密、日志
docs/        设计文档
scripts/     开发脚本（一键启动、压测等）
```

## 技术栈

Node.js >= 22 · TypeScript · Fastify 5 · Prisma + MySQL 8 · Redis（可选） · React 18 + Ant Design 5 + Vite 5 · pnpm workspace

## 快速开始（Docker）

```bash
docker compose up -d --build
```

- Web 管理后台：http://localhost:5173
- Gateway：http://localhost:8080
- Admin API：http://localhost:8081/admin

## 本地开发

1. 准备 MySQL（也可 `docker compose up -d mysql redis`）。
2. 复制并配置环境变量：参考 `.env.example`，分别放在 `packages/gateway/.env` 与 `packages/admin/.env`。
3. 安装依赖并初始化数据库：

```bash
pnpm install
pnpm --filter @llmrouter/shared exec prisma generate
pnpm --filter @llmrouter/shared exec prisma db push
```

4. 构建并启动：

```bash
pnpm -r build
powershell -ExecutionPolicy Bypass -File scripts/start-dev.ps1
```

默认端口：gateway `8080`、admin `8081`、web `5173`、mock 后端 `9999`。

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `DATABASE_URL` | MySQL 连接串 |
| `REDIS_URL` | Redis 连接串（留空则使用内存限流/缓存） |
| `PORT` / `ADMIN_PORT` / `HOST` | 端口与监听地址 |
| `JWT_SECRET` | 后台登录 JWT 签名密钥（生产必须设置为强随机串） |
| `BACKEND_API_KEY` | 转发到后端时附加的 Bearer Key（可选） |
| `PRE_CHECK_BALANCE` | 请求前是否做余额预检 |
| `ALLOW_OVERDRAFT` | 余额不足时是否允许透支 |
| `KEY_CACHE_TTL_SEC` | API Key 缓存 TTL（秒） |
| `MAX_RETRIES` | 后端失败重试次数 |
| `HEALTH_*` | 健康检查间隔 / 超时 / 阈值 |
| `FEATURES` | 启用的服务，如 `gateway,admin` |

完整示例见 [`.env.example`](.env.example)。

## 主要接口

**Gateway**（需 `Authorization: Bearer <API Key>`）

- `POST /v1/chat/completions`
- `POST /v1/completions`
- `POST /v1/embeddings`
- `POST /v1/messages`（Anthropic 协议，支持流式）
- `GET /v1/models`
- `GET /healthz`

**Admin API**（前缀 `/admin`，需 JWT 或管理员 API Key）

- `GET /admin/auth/captcha`
- `POST /admin/auth/login`
- `/admin/users`、`/admin/users/:id/usage`、`/admin/users/:id/usage-summary`
- `/admin/keys`、`/admin/models`、`/admin/backends`、`/admin/stats/*`

## 登录

后台采用「用户名 + 密码 + 图形验证码」登录，成功后返回 JWT。

- 管理员账号需在 `users` 表中配置 `username` / `passwordHash`（可通过后台「用户管理」创建或编辑）。
- 生产环境务必设置 `JWT_SECRET`，且不要开启 `DEBUG_CAPTCHA`。

## 测试

```bash
pnpm test
pnpm typecheck
```

## 安全说明

- 仓库不包含任何真实密钥，`.env` 系列文件均未纳入版本管理。
- 若本机使用 Steam++ 等工具屏蔽了 `github.com`，可使用 SSH over 443（本仓库远程已配置为 `ssh.github.com:443`）。

## License

[MIT](LICENSE) © 2026 Shaw529
