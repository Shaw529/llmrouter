# 贡献指南

感谢参与 LLM Router！本文说明如何搭建开发环境、提交变更与发起 PR。

## 报告问题

- 使用 GitHub Issues，尽量包含：复现步骤、期望结果、实际结果、日志/截图、Node/操作系统版本。
- 安全问题请勿公开提交 Issue，请私下联系维护者。

## 开发环境

```bash
# 依赖
pnpm install

# 初始化数据库（需要 MySQL）
pnpm --filter @llmrouter/shared exec prisma generate
pnpm --filter @llmrouter/shared exec prisma db push

# 构建与测试
pnpm -r build
pnpm test
pnpm typecheck
```

- 环境变量参考 `.env.example`，分别放到 `packages/gateway/.env` 与 `packages/admin/.env`。
- 本地一键启动：`powershell -ExecutionPolicy Bypass -File scripts/start-dev.ps1`。
- 默认端口：gateway `8080`、admin `8081`、web `5173`、mock 后端 `9999`。

## 分支与提交

- 从 `main` 切出功能分支，例如 `feat/usage-summary`、`fix/wrr-reset`。
- 提交信息遵循 [Conventional Commits](https://www.conventionalcommits.org/)：
  - `feat: ...` 新功能
  - `fix: ...` 缺陷修复
  - `docs: ...` 文档
  - `refactor: ...` 重构
  - `test: ...` 测试
  - `chore: ...` 构建/工具
- 一个提交聚焦一件事，避免混杂无关改动。

## 代码规范

- TypeScript 严格模式，提交前确保 `pnpm typecheck` 通过。
- 保持与现有目录结构、命名与风格一致。
- 涉及协议转换、路由、计费、鉴权等核心逻辑时，请补充或更新对应测试。
- 不要提交构建产物（`dist/`）与运行日志。

## 安全

- **不要提交任何真实密钥**：`.env`、`.env.*`、私钥、Token 均已在 `.gitignore` 中排除。
- 新增配置项请同步更新 `.env.example`（使用占位值）。
- 生产部署务必设置强随机的 `JWT_SECRET`，并关闭 `DEBUG_CAPTCHA`。

## Pull Request

1. Fork 仓库并从 `main` 创建分支。
2. 提交变更，确保 `pnpm test` 与 `pnpm typecheck` 通过。
3. 发起 PR，描述变更动机、实现方式与影响范围；如涉及界面变更请附截图。
4. 至少一位维护者 Review 通过后合并。

## 目录速览

```
packages/gateway   网关：协议适配、路由、限流、计费
packages/admin     管理 API：用户/Key/模型/后端/统计、登录
packages/web       管理后台前端（React + Ant Design + Vite）
packages/shared    共享库：Prisma、配置、计费、加密、日志
docs               设计文档
scripts            开发脚本
```
