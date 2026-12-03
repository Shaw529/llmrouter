import svgCaptcha from 'svg-captcha';
import { randomUUID } from 'node:crypto';

interface Entry {
  code: string;
  expires: number;
}

const store = new Map<string, Entry>();
const TTL = 5 * 60 * 1000;
const MAX_ENTRIES = 5000;

/** 惰性清理过期项 + 上限淘汰，避免只请求不提交导致内存无限增长。 */
function cleanup() {
  const now = Date.now();
  for (const [k, v] of store) {
    if (v.expires <= now) store.delete(k);
  }
  if (store.size > MAX_ENTRIES) {
    const overflow = store.size - MAX_ENTRIES;
    let i = 0;
    for (const k of store.keys()) {
      if (i++ >= overflow) break;
      store.delete(k);
    }
  }
}

export function createCaptcha(): { id: string; svg: string; text: string } {
  cleanup();
  const c = svgCaptcha.create({ size: 4, noise: 2, color: true, background: '#f2f2f2' });
  const id = randomUUID();
  store.set(id, { code: c.text.toLowerCase(), expires: Date.now() + TTL });
  return { id, svg: c.data, text: c.text };
}

export function verifyCaptcha(id: string, code: string): boolean {
  const e = store.get(id);
  if (!e) return false;
  store.delete(id);
  if (Date.now() > e.expires) return false;
  return e.code === code.trim().toLowerCase();
}
