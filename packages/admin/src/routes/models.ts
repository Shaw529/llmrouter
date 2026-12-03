import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma, errors, Prisma } from '@llmrouter/shared';

const createSchema = z.object({
  name: z.string().min(1),
  provider: z.string().optional(),
  pricingInput: z.number().nonnegative(),
  pricingOutput: z.number().nonnegative(),
  pricingRequest: z.number().nonnegative().optional(),
  contextWindow: z.number().int().positive().optional(),
});

const patchSchema = z.object({
  provider: z.string().optional(),
  pricingInput: z.number().nonnegative().optional(),
  pricingOutput: z.number().nonnegative().optional(),
  pricingRequest: z.number().nonnegative().optional(),
  contextWindow: z.number().int().positive().optional(),
  enabled: z.boolean().optional(),
});

function toDecimal(n: number | undefined, d = 0): Prisma.Decimal {
  return new Prisma.Decimal(Number.isFinite(n ?? d) ? (n ?? d) : d);
}

export async function registerModelRoutes(app: FastifyInstance): Promise<void> {
  app.post('/models', async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) throw errors.invalidRequest('invalid body', 'body');
    const existing = await prisma.model.findUnique({ where: { name: parsed.data.name } });
    if (existing) throw errors.invalidRequest('model name already exists', 'name');

    const model = await prisma.model.create({
      data: {
        name: parsed.data.name,
        provider: parsed.data.provider,
        pricingInput: toDecimal(parsed.data.pricingInput),
        pricingOutput: toDecimal(parsed.data.pricingOutput),
        pricingRequest: toDecimal(parsed.data.pricingRequest),
        contextWindow: parsed.data.contextWindow ?? 4096,
      },
    });
    reply.code(201).send({
      id: model.id,
      name: model.name,
      provider: model.provider,
      pricingInput: model.pricingInput.toString(),
      pricingOutput: model.pricingOutput.toString(),
      pricingRequest: model.pricingRequest.toString(),
      contextWindow: model.contextWindow,
      enabled: model.enabled,
    });
  });

  app.get('/models', async (_req, reply) => {
    const models = await prisma.model.findMany({ orderBy: { createdAt: 'desc' } });
    reply.send({
      data: models.map((m) => ({
        id: m.id,
        name: m.name,
        provider: m.provider,
        pricingInput: m.pricingInput.toString(),
        pricingOutput: m.pricingOutput.toString(),
        pricingRequest: m.pricingRequest.toString(),
        contextWindow: m.contextWindow,
        enabled: m.enabled,
        createdAt: m.createdAt,
      })),
    });
  });

  app.patch('/models/:id', async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) throw errors.invalidRequest('invalid body', 'body');
    const id = (req.params as any).id;
    const data: any = {};
    if (parsed.data.provider !== undefined) data.provider = parsed.data.provider;
    if (parsed.data.pricingInput !== undefined) data.pricingInput = toDecimal(parsed.data.pricingInput);
    if (parsed.data.pricingOutput !== undefined) data.pricingOutput = toDecimal(parsed.data.pricingOutput);
    if (parsed.data.pricingRequest !== undefined) data.pricingRequest = toDecimal(parsed.data.pricingRequest);
    if (parsed.data.contextWindow !== undefined) data.contextWindow = parsed.data.contextWindow;
    if (parsed.data.enabled !== undefined) data.enabled = parsed.data.enabled;
    try {
      const model = await prisma.model.update({ where: { id }, data });
      reply.send({ id: model.id, enabled: model.enabled });
    } catch {
      throw errors.notFound('model not found');
    }
  });

  app.delete('/models/:id', async (req, reply) => {
    const id = (req.params as any).id;
    try {
      await prisma.model.update({ where: { id }, data: { enabled: false } });
      reply.code(204).send();
    } catch {
      throw errors.notFound('model not found');
    }
  });
}