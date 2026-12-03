import type { Backend } from '@llmrouter/shared';

interface WrrNode {
  backend: Backend;
  weight: number;
  current: number;
}

export class SmoothWeightedRoundRobin {
  private nodes: WrrNode[] = [];

  reset(backends: Backend[]): void {
    this.nodes = backends
      .filter((b) => b.weight > 0)
      .map((b) => ({ backend: b, weight: b.weight, current: 0 }));
  }

  pick(): Backend | null {
    if (this.nodes.length === 0) return null;
    let total = 0;
    let best: WrrNode | null = null;
    for (const n of this.nodes) {
      n.current += n.weight;
      total += n.weight;
      if (!best || n.current > best.current) best = n;
    }
    if (!best) return null;
    best.current -= total;
    return best.backend;
  }
}

export function pickLeastConnections(
  candidates: Backend[],
  getLoad: (backendId: string) => number,
): Backend {
  return candidates.reduce((a, b) => {
    const la = getLoad(a.id) / a.maxConcurrency;
    const lb = getLoad(b.id) / b.maxConcurrency;
    return lb < la ? b : a;
  });
}

