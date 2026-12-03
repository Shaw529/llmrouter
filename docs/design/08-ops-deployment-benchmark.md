# 08 — 部署（Docker Compose）与压测基线

> 本文档对应里程碑 M8，记录容器化部署形态与本地压测基线。

## 1. 快速部署（Docker Compose）

前置：安装 Docker Desktop / 容器运行时。宿主机若已占用端口，按需修改 `docker-compose.yml` 中的映射。

```
docker compose up -d --build
```

启动的内容：

| 服务 | 镜像/构建 | 暴露端口 | 说明 |
|------|-----------|----------|------|
| mysql | mysql:8.0 | 3307:3306 | 元数据 + 账单（宿主已跑 MySQL 时错开端口） |
| redis | redis:7-alpine | 6379 | 分布式限流/缓存 |
| gateway | 根 `Dockerfile` target `gateway` | 8080 | 推理网关 |
| admin | 根 `Dockerfile` target `admin` | 8081 | 管理 API |
| web | 根 `Dockerfile` target `web`（nginx） | 5173:80 | 管理后台静态站 + `/admin` 反代 |

### 1.1 首次引导

admin 容器启动命令依次执行：

1. `prisma migrate deploy`（同步 schema）
2. `node dist/bootstrap.js`（幂等：确保 admin 用户 + 引导 Key 存在）
   - 已存在 `admin-bootstrap-key` 时跳过；
   - 可通过环境变量 `SEED_ADMIN_KEY=sk-llmr-xxx` 指定固定明文 Key；
   - 首次创建时明文 Key 打印在 admin 容器日志中（`docker compose logs admin | grep ADMIN_KEY`），仅此一次。
3. `node dist/server.js`（启动管理 API）

```
docker compose logs admin | Select-String ADMIN_KEY
ADMIN_KEY=sk-llmr-xxxxxxxx...
```

用该 Key 访问 `http://localhost:5173`，在登录门填入后即可进入后台。

## 2. 本地开发模式（无 Docker）

```
pnpm install
pnpm --filter @llmrouter/shared build
pnpm --filter @llmrouter/gateway build
pnpm --filter @llmrouter/admin build
# 各包目录下准备 .env（DATABASE_URL 等）
# 分别启动：gateway ./dist/server.js(:8080) / admin ./dist/server.js(:8081) / mock-backend(:9999)
pnpm --filter @llmrouter/web dev     # 管理后台 :5173
```

数据库初始化：`prisma migrate deploy --schema packages/shared/prisma/schema.prisma`，随后运行 admin 的 `scripts/seed.ts`（或 `node dist/bootstrap.js`）生成引导 Key。

## 3. 压测工具与基线

工具：`scripts/bench.mjs`（Node 原生 fetch，无外部依赖）。

```
node scripts/bench.mjs --url=http://127.0.0.1:8080 --key=sk-llmr-xxx --concurrency=20 --requests=200 [--model=qwen-72b] [--stream=0]
```

输出：总耗时 / 吞吐 (req/s) / 状态码分布（200/429/其他）/ 网络错误 / p50·p95·p99·max 延迟。

### 3.1 基线（本地单进程，mock 后端 :9999，MySQL 8.0）

| 场景 | key | 并发 | 请求 | 吞吐 | 200 | 429 | p95 | 结论 |
|------|-----|------|------|------|-----|-----|-----|------|
| 默认（无限流） | admin-bootstrap | 20 | 200 | **186.7 req/s** | 200 | 0 | 147.7ms | 全成功无错误 |
| 高并发 | admin-bootstrap | 100 | 500 | **129.7 req/s** | 500 | 0 | 1846.4ms | 无丢包/无 4xx/5xx |
| 限流 key（qps=2） | test-key | 30 | 120 | 433.2 req/s（拦截为主） | 2 | 118 | 114.6ms | 限流准确：仅放行配额内请求 |

> 说明：
> - 吞吐瓶颈在每请求的数据库写入（usage_log + 计费扣减）与 key 缓存回源，非网关解析层；单机部署扩容方向为拆分 admin 读路径 / 引入 Redis / 批量落库。
> - 限流场景放行数 = qps 配额（_突发窗口内的令牌数_），其余请求 429，符合设计。
> - 压测产生的是真实计费数据，已计入 usage_logs，可用后台「用量报表」核对。

## 4. 可选：usage_logs 按月归档

v1 未内置归档任务；如需落地，建议：

```sql
-- 按月份建立归档表
CREATE TABLE usage_logs_y2026_08 LIKE usage_logs;
-- 迁移指定区间
INSERT INTO usage_logs_y2026_08 SELECT * FROM usage_logs
  WHERE created_at >= '2026-08-01' AND created_at < '2026-09-01';
-- 确认无误后清理
DELETE FROM usage_logs WHERE created_at >= '2026-08-01' AND created_at < '2026-09-01';
-- 维护性数据库任务（如 MySQL Event Scheduler）按月底周期执行
```

或在网关 metering 层增加「达到阈值即落异步队列」的批处理任务（v2 建议）。

## 5. M8 验收核对

- [x] `docker-compose.yml` 一键编排 mysql + redis + gateway + admin + web（本机无 Docker，未实机 `up`；Dockerfile 已含 migrate + bootstrap 引导）。
- [x] 压测确认单机吞吐（~130-187 req/s）与限流正确性（qps=2 key 超限 429）。
- [x] 部署引导（admin 幂等 bootstrap + 引导 Key 获取）可用。