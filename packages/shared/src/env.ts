import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

export type Env = Record<string, string>;

function loadDotEnvFile(filePath: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!existsSync(filePath)) return result;
  const content = readFileSync(filePath, 'utf8');
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

export function parseEnv(): Env {
  const cwd = process.cwd();
  const files = [resolve(cwd, '.env'), resolve(cwd, '.env.local')];
  const merged: Env = {};
  for (const file of files) {
    Object.assign(merged, loadDotEnvFile(file));
  }
  // 进程环境变量优先；同时把只在 process.env 中出现的键也纳入，
  // 这样容器部署（没有 .env 文件、只注入环境变量）时配置不会丢失。
  const final: Env = {};
  for (const [k, v] of Object.entries(merged)) {
    final[k] = process.env[k] ?? v;
  }
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && final[k] === undefined) final[k] = v;
  }
  return final;
}
