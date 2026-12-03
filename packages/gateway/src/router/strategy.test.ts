import { describe, it, expect } from 'vitest';
import { SmoothWeightedRoundRobin, pickLeastConnections } from './strategy';
import type { Backend } from '@llmrouter/shared';

function backend(id: string, weight: number, maxConcurrency = 10): Backend {
  return {
    id,
    weight,
    maxConcurrency,
  } as Backend;
}

describe('SmoothWeightedRoundRobin', () => {
  it('按权重分配（权重 3:1，30 次中约为 3:1）', () => {
    const wrr = new SmoothWeightedRoundRobin();
    wrr.reset([backend('a', 3), backend('b', 1)]);
    const counts: Record<string, number> = { a: 0, b: 0 };
    for (let i = 0; i < 40; i++) counts[wrr.pick()!.id]++;
    expect(counts.a).toBe(30);
    expect(counts.b).toBe(10);
  });

  it('reset 后立即使用新候选集（后台改权重生效）', () => {
    const wrr = new SmoothWeightedRoundRobin();
    wrr.reset([backend('a', 1)]);
    expect(wrr.pick()!.id).toBe('a');
    wrr.reset([backend('b', 1)]);
    expect(wrr.pick()!.id).toBe('b');
  });

  it('无候选时返回 null', () => {
    const wrr = new SmoothWeightedRoundRobin();
    expect(wrr.pick()).toBeNull();
    wrr.reset([backend('zero', 0)]);
    expect(wrr.pick()).toBeNull();
  });
});

describe('pickLeastConnections', () => {
  it('选择负载率最低的后端', () => {
    const a = backend('a', 1, 10);
    const b = backend('b', 1, 10);
    const load: Record<string, number> = { a: 9, b: 1 };
    expect(pickLeastConnections([a, b], (id) => load[id]).id).toBe('b');
  });
});
