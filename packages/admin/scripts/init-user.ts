import { prisma } from '@llmrouter/shared';
import bcrypt from 'bcryptjs';

const id = 'cmt2n67g80004xkm8ddu6yxj1';
const username = 'test';
const password = 'test123';

async function main() {
  const hash = await bcrypt.hash(password, 10);
  await prisma.user.update({
    where: { id },
    data: { username, passwordHash: hash, role: 'admin' },
  });
  const u = await prisma.user.findUnique({ where: { id }, select: { username: true, passwordHash: true } });
  console.log('init ok:', u);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
