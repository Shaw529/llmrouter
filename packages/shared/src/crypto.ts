import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export function generateApiKey(): { plaintext: string; hash: string; prefix: string } {
  const plaintext = 'sk-llmr-' + randomBytes(32).toString('base64url');
  const hash = sha256(plaintext);
  const prefix = plaintext.slice(0, 8);
  return { plaintext, hash, prefix };
}

export function verifyKey(input: string, storedHash: string): boolean {
  const hash = sha256(input);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(storedHash, 'hex');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
