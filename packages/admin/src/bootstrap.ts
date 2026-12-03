import { prisma, generateApiKey, sha256, loadConfig } from '@llmrouter/shared';

const ADMIN_EMAIL = 'admin@llmrouter.local';

export async function bootstrapAdmin(): Promise<void> {
  loadConfig();

  const user = await prisma.user.upsert({
    where: { email: ADMIN_EMAIL },
    update: {},
    create: { name: 'Admin', email: ADMIN_EMAIL, role: 'admin' },
  });

  const existing = await prisma.apiKey.findFirst({
    where: { userId: user.id, name: 'admin-bootstrap-key', status: 'ACTIVE' },
  });
  if (existing) {
    console.log('bootstrap admin key 已存在，跳过创建。');
    return;
  }

  const explicit = process.env.SEED_ADMIN_KEY?.trim();
  let plaintext: string;
  let hash: string;
  let prefix: string;
  if (explicit) {
    plaintext = explicit;
    hash = sha256(explicit);
    prefix = explicit.startsWith('sk-llmr-') ? explicit.slice(0, 14) : explicit.slice(0, 8);
  } else {
    ({ plaintext, hash, prefix } = generateApiKey());
  }

  const key = await prisma.apiKey.create({
    data: {
      userId: user.id,
      name: 'admin-bootstrap-key',
      keyHash: hash,
      keyPrefix: prefix,
    },
  });

  console.log(
    JSON.stringify({
      ADMIN_USER_ID: user.id,
      ADMIN_KEY: plaintext,
      KEY_ID: key.id,
      note: '保存此 key，仅此一次显示。',
    }),
  );
}

if (require.main === module) {
  bootstrapAdmin()
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}