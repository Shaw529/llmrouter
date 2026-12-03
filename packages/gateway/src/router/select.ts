import { prisma, errors } from '@llmrouter/shared';
import type { Backend } from '@llmrouter/shared';
import { SmoothWeightedRoundRobin } from './strategy';

const wrrInstances = new Map<string, { wrr: SmoothWeightedRoundRobin; sig: string }>();
const inFlight = new Map<string, number>();

/** 后端列表短 TTL 缓存：热路径避免每次请求都查库，1 秒内配置变更延迟可接受。 */
const backendCache = new Map<string, { at: number; items: Backend[] }>();
const BACKEND_CACHE_TTL_MS = 1000;

/** 模型短 TTL 缓存：推理热路径避免每次请求都查 model 表。 */
const modelCache = new Map<string, { at: number; model: any }>();
const MODEL_CACHE_TTL_MS = 1000;

export function incrementInFlight(backendId: string): void {
  inFlight.set(backendId, (inFlight.get(backendId) ?? 0) + 1);
}

export function decrementInFlight(backendId: string): void {
  const cur = inFlight.get(backendId) ?? 0;
  if (cur > 0) inFlight.set(backendId, cur - 1);
}

export function getInFlight(backendId: string): number {
  return inFlight.get(backendId) ?? 0;
}

export function invalidateBackendCache(modelId?: string): void {
  if (modelId) backendCache.delete(modelId);
  else backendCache.clear();
}

export function invalidateModelCache(name?: string): void {
  if (name) modelCache.delete(name);
  else modelCache.clear();
}

export async function loadModelByName(name: string): Promise<any> {
  const cached = modelCache.get(name);
  if (cached && Date.now() - cached.at < MODEL_CACHE_TTL_MS) return cached.model;
  const model = await prisma.model.findUnique({ where: { name } });
  if (model) modelCache.set(name, { at: Date.now(), model });
  return model;
}

async function loadBackends(modelId: string): Promise<Backend[]> {
  const cached = backendCache.get(modelId);
  if (cached && Date.now() - cached.at < BACKEND_CACHE_TTL_MS) return cached.items;
  const items = await prisma.backend.findMany({
    where: { modelId, status: { not: 'OFFLINE' } },
  });
  backendCache.set(modelId, { at: Date.now(), items });
  return items;
}

function getWrr(modelId: string, priority: number, candidates: Backend[]): SmoothWeightedRoundRobin {
  const key = `${modelId}:${priority}`;
  const sig = candidates.map((b) => `${b.id}:${b.weight}`).join(',');
  let entry = wrrInstances.get(key);
  if (!entry) {
    entry = { wrr: new SmoothWeightedRoundRobin(), sig: '' };
    wrrInstances.set(key, entry);
  }
  // 只有候选集（id + 权重）变化时才重置 WRR 状态。之前每次请求都 reset 会把 current 清零，
  // 导致平滑加权轮询退化成“总是选第一个”，配置的 weight 形同虚设。
  if (entry.sig !== sig) {
    entry.wrr.reset(candidates);
    entry.sig = sig;
  }
  return entry.wrr;
}

export async function selectBackend(
  model: { id: string },
  exclude: Set<string> = new Set(),
): Promise<Backend> {
  // 调用方（inference）已查过 model 并校验 enabled，这里不再重复查库。
  const backends = await loadBackends(model.id);

  if (backends.length === 0) throw errors.backendUnavailable();

  const candidatesRaw = backends.filter((b) => !exclude.has(b.id));
  if (candidatesRaw.length === 0) throw errors.backendUnavailable();

  // 按 priority 分组，取最小优先组
  const byPriority = new Map<number, Backend[]>();
  for (const b of candidatesRaw) {
    const arr = byPriority.get(b.priority) ?? [];
    arr.push(b);
    byPriority.set(b.priority, arr);
  }
  const minPriority = Math.min(...byPriority.keys());
  const candidates = byPriority.get(minPriority) ?? [];

  // 并发未满者优先进入轮询池；全部打满时退化为全量轮询（避免直接失败）。
  const healthy = candidates.filter((b) => getInFlight(b.id) < b.maxConcurrency);
  const pool = healthy.length > 0 ? healthy : candidates;

  const wrr = getWrr(model.id, minPriority, pool);
  const selected = wrr.pick() ?? pool[0];
  if (!selected) throw errors.backendUnavailable();

  // 若选中后端已满并发，选下一个未满的
  if (getInFlight(selected.id) >= selected.maxConcurrency) {
    const free = pool.find((b) => getInFlight(b.id) < b.maxConcurrency);
    if (free) return free;
  }

  return selected;
}
