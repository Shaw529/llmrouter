import { prisma } from './prisma';
import { Prisma } from '@prisma/client';

export function calcCost(
  promptTokens: number,
  completionTokens: number,
  model: { pricingInput: Prisma.Decimal; pricingOutput: Prisma.Decimal; pricingRequest: Prisma.Decimal },
): Prisma.Decimal {
  const pi = new Prisma.Decimal(model.pricingInput.toString());
  const po = new Prisma.Decimal(model.pricingOutput.toString());
  const pr = new Prisma.Decimal(model.pricingRequest.toString());
  return pi
    .mul(promptTokens)
    .div(1000)
    .add(po.mul(completionTokens).div(1000))
    .add(pr);
}

export async function getBalance(userId: string): Promise<Prisma.Decimal> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { balance: true } });
  return user?.balance ?? new Prisma.Decimal(0);
}

export async function deduct(userId: string, cost: Prisma.Decimal): Promise<boolean> {
  const res = await prisma.$executeRaw`
    UPDATE users SET balance = balance - ${cost}
    WHERE id = ${userId} AND balance >= ${cost}
  `;
  return res === 1;
}

export async function recharge(userId: string, amount: Prisma.Decimal, note?: string): Promise<Prisma.Decimal> {
  await prisma.$executeRaw`UPDATE users SET balance = balance + ${amount} WHERE id = ${userId}`;
  const balanceAfter = await getBalance(userId);
  await prisma.billingTransaction.create({
    data: {
      userId,
      type: 'RECHARGE',
      amount,
      balanceAfter,
      refType: 'manual_recharge',
      note,
    },
  });
  return balanceAfter;
}
