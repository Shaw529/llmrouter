import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma, errors, recharge, Prisma } from '@llmrouter/shared';
import { hashPassword } from '../lib/password';

const usernameSchema = z
  .string()
  .min(3)
  .max(64)
  .regex(/^[a-zA-Z0-9_.-]+$/, 'username only allows letters, digits, _ . -');

const createSchema = z.object({
  name: z.string().min(1),
  username: usernameSchema.optional(),
  password: z.string().min(6).max(128).optional(),
  email: z.string().email().optional(),
  role: z.enum(['user', 'admin']).optional(),
});

const patchSchema = z.object({
  name: z.string().min(1).optional(),
  username: usernameSchema.optional(),
  password: z.string().min(6).max(128).optional(),
  email: z.string().email().optional(),
  role: z.enum(['user', 'admin']).optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  quotaConfig: z.record(z.unknown()).optional(),
});

const rechargeSchema = z.object({
  amount: z.number().finite().positive().multipleOf(0.000001),
  note: z.string().optional(),
});

const toNum = (v: unknown): number => (v == null ? 0 : Number(String(v)));

export async function registerUserRoutes(app: FastifyInstance): Promise<void> {
  app.post('/users', async (req, reply) => {
    const body = createSchema.safeParse(req.body);
    if (!body.success) throw errors.invalidRequest('invalid body', 'body');
    const email = body.data.email?.toLowerCase();
    const username = body.data.username;
    if (email) {
      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) throw errors.invalidRequest('email already exists', 'email');
    }
    if (username) {
      const existing = await prisma.user.findUnique({ where: { username } });
      if (existing) throw errors.invalidRequest('username already exists', 'username');
    }

    const user = await prisma.user.create({
      data: {
        name: body.data.name,
        username,
        passwordHash: body.data.password ? await hashPassword(body.data.password) : undefined,
        email,
        role: body.data.role ?? 'user',
      },
    });
    reply.code(201).send({
      id: user.id,
      name: user.name,
      username: user.username,
      email: user.email,
      role: user.role,
      status: user.status,
      balance: user.balance.toString(),
      createdAt: user.createdAt,
    });
  });

  app.get('/users', async (req, reply) => {
    const page = Math.max(1, Number((req.query as any)?.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number((req.query as any)?.pageSize ?? 20)));
    const q = typeof (req.query as any)?.q === 'string' ? (req.query as any).q : '';
    const where = q
      ? {
          OR: [
            { name: { contains: q } },
            { email: { contains: q } },
            { username: { contains: q } },
          ],
        }
      : {};
    const [total, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    reply.send({
      data: users.map((u) => ({
        id: u.id,
        name: u.name,
        username: u.username,
        email: u.email,
        role: u.role,
        status: u.status,
        balance: u.balance.toString(),
        createdAt: u.createdAt,
      })),
      total,
      page,
      pageSize,
    });
  });

  app.get('/users/:id', async (req, reply) => {
    const user = await prisma.user.findUnique({
      where: { id: (req.params as any).id },
      include: { _count: { select: { apiKeys: true } } },
    });
    if (!user) throw errors.notFound('user not found');
    reply.send({
      id: user.id,
      name: user.name,
      username: user.username,
      email: user.email,
      role: user.role,
      status: user.status,
      balance: user.balance.toString(),
      quotaConfig: user.quotaConfig,
      keyCount: user._count.apiKeys,
      createdAt: user.createdAt,
    });
  });

  app.patch('/users/:id', async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) throw errors.invalidRequest('invalid body', 'body');
    const id = (req.params as any).id;
    const data: any = {};
    if (parsed.data.name !== undefined) data.name = parsed.data.name;
    if (parsed.data.status !== undefined) data.status = parsed.data.status;
    if (parsed.data.role !== undefined) data.role = parsed.data.role;
    if (parsed.data.username !== undefined) {
      const existing = await prisma.user.findUnique({ where: { username: parsed.data.username } });
      if (existing && existing.id !== id) throw errors.invalidRequest('username already exists', 'username');
      data.username = parsed.data.username;
    }
    if (parsed.data.password !== undefined) {
      data.passwordHash = await hashPassword(parsed.data.password);
    }
    if (parsed.data.email !== undefined) {
      const email = parsed.data.email.toLowerCase();
      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing && existing.id !== id) throw errors.invalidRequest('email already exists', 'email');
      data.email = email;
    }
    if (parsed.data.quotaConfig !== undefined) data.quotaConfig = parsed.data.quotaConfig;
    try {
      const user = await prisma.user.update({ where: { id }, data });
      reply.send({ id: user.id, status: user.status, balance: user.balance.toString() });
    } catch {
      throw errors.notFound('user not found');
    }
  });

  app.post('/users/:id/recharge', async (req, reply) => {
    const parsed = rechargeSchema.safeParse(req.body);
    if (!parsed.success) throw errors.invalidRequest('amount must be positive number', 'amount');
    const id = (req.params as any).id;
    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) throw errors.notFound('user not found');
    const balanceAfter = await recharge(id, new Prisma.Decimal(parsed.data.amount), parsed.data.note);
    reply.send({ id, balanceAfter: balanceAfter.toString() });
  });

  app.get('/users/:id/usage', async (req, reply) => {
    const id = (req.params as any).id;
    const page = Math.max(1, Number((req.query as any)?.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number((req.query as any)?.pageSize ?? 20)));
    const where: any = { userId: id };
    if (typeof (req.query as any)?.modelId === 'string') where.modelId = (req.query as any).modelId;
    if (typeof (req.query as any)?.from === 'string') {
      where.createdAt = { gte: new Date((req.query as any).from) };
    }
    if (typeof (req.query as any)?.to === 'string') {
      where.createdAt = { ...(where.createdAt ?? {}), lte: new Date((req.query as any).to) };
    }
    const [total, logs] = await Promise.all([
      prisma.usageLog.count({ where }),
      prisma.usageLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { model: { select: { name: true } } },
      }),
    ]);
    reply.send({
      data: logs.map((l) => ({
        id: l.id,
        requestId: l.requestId,
        model: l.model?.name,
        promptTokens: l.promptTokens,
        completionTokens: l.completionTokens,
        totalTokens: l.totalTokens,
        latencyMs: l.latencyMs,
        statusCode: l.statusCode,
        cost: l.cost.toString(),
        status: l.status,
        createdAt: l.createdAt,
      })),
      total,
      page,
      pageSize,
    });
  });

  /** 用量汇总 + 额度进度：累计 / 本月 tokens 与花费、累计充值、当前余额。 */
  app.get('/users/:id/usage-summary', async (req, reply) => {
    const id = (req.params as any).id;
    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, name: true, username: true, balance: true, quotaConfig: true, status: true },
    });
    if (!user) throw errors.notFound('user not found');

    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const [totalAgg, monthAgg, rechargeAgg] = await Promise.all([
      prisma.usageLog.aggregate({
        where: { userId: id },
        _count: true,
        _sum: { promptTokens: true, completionTokens: true, cost: true },
      }),
      prisma.usageLog.aggregate({
        where: { userId: id, createdAt: { gte: monthStart } },
        _count: true,
        _sum: { promptTokens: true, completionTokens: true, cost: true },
      }),
      prisma.billingTransaction.aggregate({
        where: { userId: id, type: 'RECHARGE' },
        _sum: { amount: true },
      }),
    ]);

    reply.send({
      user: {
        id: user.id,
        name: user.name,
        username: user.username,
        balance: user.balance.toString(),
        status: user.status,
        quotaConfig: user.quotaConfig,
      },
      total: {
        requests: totalAgg._count,
        promptTokens: totalAgg._sum.promptTokens ?? 0,
        completionTokens: totalAgg._sum.completionTokens ?? 0,
        cost: toNum(totalAgg._sum.cost),
      },
      month: {
        requests: monthAgg._count,
        promptTokens: monthAgg._sum.promptTokens ?? 0,
        completionTokens: monthAgg._sum.completionTokens ?? 0,
        cost: toNum(monthAgg._sum.cost),
      },
      rechargeTotal: toNum(rechargeAgg._sum.amount),
    });
  });
}
