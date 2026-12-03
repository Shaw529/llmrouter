import { prisma, Prisma, getLogger, errors, loadConfig } from '@llmrouter/shared';
import type { RequestContext } from '@llmrouter/shared';
import { calcCost } from '@llmrouter/shared';

const logger = getLogger();

export { calcCost, getBalance, deduct, recharge } from '@llmrouter/shared';

export interface SettleMeta {
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  statusCode: number;
  status: 'SUCCESS' | 'ERROR';
  modelId: string;
  backendId: string;
  /** 模型单价由调用方传入，避免结算事务内重复查 model 表。 */
  pricing: { pricingInput: Prisma.Decimal; pricingOutput: Prisma.Decimal; pricingRequest: Prisma.Decimal };
}

/**
 * 请求完成后异步结算：写 usage_log + 扣费 + 写流水。
 *
 * 幂等由 requestId 唯一索引 + 事务双重保证：
 * - 事务内先查再写，并发下由唯一索引兜底（捕获 P2002 视为已结算）。
 * - 扣款与流水在同一事务内完成，避免只扣钱不记账或只记账不扣钱。
 */
export async function settleUsage(ctx: RequestContext, meta: SettleMeta): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      const existing = await tx.usageLog.findUnique({
        where: { requestId: ctx.requestId },
        select: { id: true },
      });
      if (existing) return;

      const cost = calcCost(meta.promptTokens, meta.completionTokens, meta.pricing);

      const usageLog = await tx.usageLog.create({
        data: {
          apiKeyId: ctx.apiKeyId,
          userId: ctx.userId,
          modelId: meta.modelId,
          backendId: meta.backendId,
          requestId: ctx.requestId,
          promptTokens: meta.promptTokens,
          completionTokens: meta.completionTokens,
          totalTokens: meta.promptTokens + meta.completionTokens,
          latencyMs: meta.latencyMs,
          statusCode: meta.statusCode,
          cost,
          status: meta.status,
        },
      });

      if (meta.status === 'ERROR' || cost.lte(0)) return;

      let deducted = cost;
      if (loadConfig().allowOverdraft) {
        await tx.$executeRaw`UPDATE users SET balance = balance - ${cost} WHERE id = ${ctx.userId}`;
      } else {
        const ok = await tx.$executeRaw`
          UPDATE users SET balance = balance - ${cost}
          WHERE id = ${ctx.userId} AND balance >= ${cost}
        `;
        if (!ok) {
          deducted = new Prisma.Decimal(0);
          await tx.usageLog.update({ where: { id: usageLog.id }, data: { cost: deducted } });
          logger.warn(
            { userId: ctx.userId, cost: cost.toString(), requestId: ctx.requestId },
            'deduct skipped: insufficient balance (set ALLOW_OVERDRAFT=true to permit overdraft)',
          );
        }
      }

      if (deducted.gt(0)) {
        const user = await tx.user.findUnique({
          where: { id: ctx.userId },
          select: { balance: true },
        });
        await tx.billingTransaction.create({
          data: {
            userId: ctx.userId,
            type: 'DEDUCT',
            amount: deducted.negated(),
            balanceAfter: user?.balance ?? new Prisma.Decimal(0),
            refType: 'usage_log',
            refId: usageLog.id,
          },
        });
      }
    });
  } catch (e) {
    // 唯一键冲突说明并发下已有同一 requestId 完成结算，安全忽略。
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return;
    logger.error({ err: e, requestId: ctx.requestId }, 'settleUsage failed');
  }
}

/**
 * 余额预检：若开启，估算最大成本并拦截。
 */
export async function preCheckBalance(
  ctx: RequestContext,
  estimateTokens: number,
  model: { pricingInput: Prisma.Decimal; pricingOutput: Prisma.Decimal },
): Promise<void> {
  // Redis 缓存反序列化后 balance 可能变成 string，这里统一还原成 Decimal 再比较。
  const balance = Prisma.Decimal.isDecimal(ctx.user.balance)
    ? ctx.user.balance
    : new Prisma.Decimal(ctx.user.balance as any);
  const cost = calcCost(estimateTokens, estimateTokens, { ...model, pricingRequest: new Prisma.Decimal(0) });
  if (balance.lessThan(cost)) {
    throw errors.insufficientBalance();
  }
}
