import { prisma, getLogger, loadConfig } from '@llmrouter/shared';
import type { Backend } from '@llmrouter/shared';

const logger = getLogger();

interface HealthState {
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  status: 'ONLINE' | 'OFFLINE' | 'DEGRADED';
  lastCheckAt: number;
  /** true = 由连续失败自动熔断为 OFFLINE，允许健康检查自动恢复；人工下线不自动拉起。 */
  autoOffline: boolean;
}

const states = new Map<string, HealthState>();

function defaultState(status: HealthState['status'] = 'ONLINE'): HealthState {
  return {
    consecutiveFailures: 0,
    consecutiveSuccesses: 0,
    status,
    lastCheckAt: 0,
    autoOffline: false,
  };
}

export function getBackendState(backendId: string): HealthState {
  return states.get(backendId) ?? defaultState();
}

async function probe(backend: Backend): Promise<boolean> {
  const hc = (backend.healthCheck ?? {}) as {
    path?: string;
    timeoutMs?: number;
  };
  const config = loadConfig();
  const timeout = hc.timeoutMs ?? config.healthTimeoutMs;
  const path = hc.path ?? '/health';

  const url = backend.url.replace(/\/$/, '') + path;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      method: 'GET',
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkBackend(backend: Backend): Promise<void> {
  const config = loadConfig();
  const hc = (backend.healthCheck ?? {}) as {
    consecutiveFailures?: number;
    consecutiveSuccesses?: number;
  };
  const ok = await probe(backend);
  const now = Date.now();

  let s = states.get(backend.id);
  if (!s) {
    // 首次见到该后端：DB 已是 OFFLINE 时按“人工下线”处理，不自动恢复。
    s = defaultState(backend.status);
    states.set(backend.id, s);
  } else if (backend.status !== s.status) {
    // 管理端改动了 DB 状态，以 DB 为准重置内部熔断计数。
    s.status = backend.status;
    s.autoOffline = false;
    s.consecutiveFailures = 0;
    s.consecutiveSuccesses = 0;
  }
  s.lastCheckAt = now;

  if (ok) {
    s.consecutiveFailures = 0;
    s.consecutiveSuccesses++;
    const needed = hc.consecutiveSuccesses ?? config.healthSuccesses;
    if (s.status !== 'ONLINE' && s.autoOffline && s.consecutiveSuccesses >= needed) {
      s.status = 'ONLINE';
      s.autoOffline = false;
      logger.info({ backendId: backend.id, name: backend.name }, 'backend recovered');
      await prisma.backend
        .update({ where: { id: backend.id }, data: { status: 'ONLINE' } })
        .catch((e) => logger.error({ err: e }, 'update backend status failed'));
    }
  } else {
    s.consecutiveSuccesses = 0;
    s.consecutiveFailures++;
    const needed = hc.consecutiveFailures ?? config.healthFailures;
    if (s.status === 'ONLINE' && s.consecutiveFailures >= needed) {
      s.status = 'OFFLINE';
      s.autoOffline = true;
      logger.warn({ backendId: backend.id, name: backend.name }, 'backend marked offline');
      await prisma.backend
        .update({ where: { id: backend.id }, data: { status: 'OFFLINE' } })
        .catch((e) => logger.error({ err: e }, 'update backend status failed'));
    }
  }
}

export function startHealthCheck(): void {
  const config = loadConfig();
  const interval = config.healthIntervalSec * 1000;
  const timer = setInterval(async () => {
    try {
      // 关键：必须扫描全部后端（含 OFFLINE），否则被熔断的后端永远没有再次探测的机会。
      const backends = await prisma.backend.findMany();
      for (const b of backends) {
        // 串行执行避免并发打爆后端；单实例内部状态按 id 隔离。
        try {
          await checkBackend(b);
        } catch (e) {
          logger.error({ err: e, backendId: b.id }, 'health check error');
        }
      }
    } catch (e) {
      logger.error({ err: e }, 'health check loop error');
    }
  }, interval);
  timer.unref();
}
