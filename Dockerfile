# ---- 构建产物 + Prisma Client ----
FROM node:22-alpine AS builder
WORKDIR /app
RUN corepack enable

COPY pnpm-workspace.yaml package.json tsconfig.base.json pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/shared/prisma packages/shared/prisma
COPY packages/gateway/package.json packages/gateway/package.json
COPY packages/admin/package.json packages/admin/package.json
COPY packages/web/package.json packages/web/package.json

RUN pnpm install --frozen-lockfile

COPY . .

RUN pnpm --filter @llmrouter/shared build \
  && pnpm --filter @llmrouter/gateway build \
  && pnpm --filter @llmrouter/admin build \
  && pnpm --filter @llmrouter/web build \
  && pnpm --filter @llmrouter/shared exec prisma generate

# ---- 裁剪掉 devDependencies（typescript / vitest / tsx 等） ----
FROM builder AS pruned
RUN pnpm prune --prod

# ---- 数据库迁移：独立一次性任务，避免多容器并发 migrate ----
FROM builder AS migrate
ENV NODE_ENV=production
CMD ["sh", "-c", "pnpm --filter @llmrouter/shared exec prisma migrate deploy"]

# ---- gateway ----
FROM node:22-alpine AS gateway
WORKDIR /app
ENV NODE_ENV=production
COPY --from=pruned /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=pruned /app/node_modules ./node_modules
COPY --from=pruned /app/packages/shared ./packages/shared
COPY --from=pruned /app/packages/gateway/package.json ./packages/gateway/package.json
COPY --from=pruned /app/packages/gateway/dist ./packages/gateway/dist
WORKDIR /app/packages/gateway
EXPOSE 8080
CMD ["node", "dist/server.js"]

# ---- admin ----
FROM node:22-alpine AS admin
WORKDIR /app
ENV NODE_ENV=production
COPY --from=pruned /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=pruned /app/node_modules ./node_modules
COPY --from=pruned /app/packages/shared ./packages/shared
COPY --from=pruned /app/packages/admin/package.json ./packages/admin/package.json
COPY --from=pruned /app/packages/admin/dist ./packages/admin/dist
WORKDIR /app/packages/admin
EXPOSE 8081
CMD ["node", "dist/server.js"]

# ---- web (nginx 静态站点 + /admin 反代) ----
FROM nginx:1.27-alpine AS web
COPY --from=builder /app/packages/web/dist /usr/share/nginx/html
COPY packages/web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
