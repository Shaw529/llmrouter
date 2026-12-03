/**
 * 进程优雅关闭辅助：跟踪 fire-and-forget 的后台任务（计费结算、用量上报等），
 * 在收到 SIGTERM/SIGINT 时先等待这些任务收尾，再断开数据库/HTTP 服务。
 */

const pending = new Set<Promise<unknown>>();

/** 注册一个后台任务；任务自然结束后自动从集合中移除。 */
export function trackPromise<T>(promise: Promise<T>): Promise<T> {
  pending.add(promise);
  // 用 then 而非 finally，避免派生出未处理的 rejection。
  promise.then(
    () => pending.delete(promise),
    () => pending.delete(promise),
  );
  return promise;
}

/** 等待所有已注册的后台任务结束（带超时保护）。 */
export async function drainPending(timeoutMs = 5000): Promise<void> {
  if (pending.size === 0) return;
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.allSettled([...pending]),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
      timer.unref();
    }),
  ]);
  if (timer) clearTimeout(timer);
}

/** 安装 SIGTERM/SIGINT 处理器：关闭服务 -> 等待后台任务 -> 断开 Prisma。 */
export function installGracefulShutdown(opts: {
  close: () => Promise<void> | void;
  onShutdown?: () => Promise<void> | void;
}): void {
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await opts.close();
      await drainPending();
      await opts.onShutdown?.();
    } finally {
      process.exit(0);
    }
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
}
