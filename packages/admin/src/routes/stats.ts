import type { FastifyInstance } from 'fastify';
import { prisma } from '@llmrouter/shared';

function parseDateParam(v: unknown): Date | undefined {
  if (typeof v !== 'string' || !v) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export async function registerStatsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/stats/overview', async (_req, reply) => {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const [userCount, keyCount, totalAgg, todayAgg, revenueAgg] = await Promise.all([
      prisma.user.count(),
      prisma.apiKey.count({ where: { status: 'ACTIVE' } }),
      prisma.usageLog.aggregate({
        _count: true,
        _sum: { totalTokens: true, cost: true },
      }),
      prisma.usageLog.aggregate({
        _count: true,
        _sum: { totalTokens: true },
        where: { createdAt: { gte: todayStart } },
      }),
      prisma.billingTransaction.aggregate({
        _sum: { amount: true },
        where: { type: 'DEDUCT' },
      }),
    ]);

    reply.send({
      userCount,
      keyCount,
      totalRequests: totalAgg._count,
      totalTokens: totalAgg._sum.totalTokens ?? 0,
      totalRevenue: Number(revenueAgg._sum.amount?.toString() ?? '0') * -1,
      todayRequests: todayAgg._count,
      todayTokens: todayAgg._sum.totalTokens ?? 0,
    });
  });

  app.get('/stats/usage', async (req, reply) => {
    const from = parseDateParam((req.query as any)?.from) ?? new Date('2020-01-01');
    const to = parseDateParam((req.query as any)?.to) ?? new Date();
    const modelId = typeof (req.query as any)?.modelId === 'string' ? (req.query as any).modelId : undefined;

    const where: any = { createdAt: { gte: from, lte: to } };
    if (modelId) where.modelId = modelId;

    const groupBy = await prisma.usageLog.groupBy({
      by: ['modelId'],
      where,
      _count: true,
      _sum: {
        promptTokens: true,
        completionTokens: true,
        cost: true,
      },
    });

    const modelNames = await prisma.model.findMany({ select: { id: true, name: true } });
    const nameMap = new Map(modelNames.map((m) => [m.id, m.name]));

    reply.send({
      data: groupBy.map((g) => ({
        modelId: g.modelId,
        modelName: g.modelId ? (nameMap.get(g.modelId) ?? null) : null,
        requests: g._count,
        promptTokens: g._sum.promptTokens ?? 0,
        completionTokens: g._sum.completionTokens ?? 0,
        cost: g._sum.cost?.toString() ?? '0',
      })),
    });
  });
}