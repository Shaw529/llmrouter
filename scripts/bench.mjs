// 轻量压测脚本：N 并发 × M 请求，POST /v1/chat/completions 打网关，统计状态分布 / QPS / 延迟分位。
// 用法: node scripts/bench.mjs --url http://127.0.0.1:8080 --key sk-xxx [--concurrency 20] [--requests 300] [--model qwen-72b] [--stream 0]
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const m = process.argv[i].match(/^--(\w+)=(.*)$/);
  if (m) args[m[1]] = m[2];
}

const url = (args.url || 'http://127.0.0.1:8080').replace(/\/$/, '');
const key = args.key || '';
const concurrency = Number(args.concurrency || 20);
const total = Number(args.requests || 300);
const model = args.model || 'qwen-72b';
const stream = Number(args.stream || 0) === 1;

const body = JSON.stringify({ model, messages: [{ role: 'user', content: 'bench' }], stream });

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.round((p / 100) * (sorted.length - 1)));
  return sorted[idx];
}

async function run() {
  const latencies = [];
  const counts = {};
  let ok = 0;
  let started = Date.now();

  const worker = async () => {
    while (true) {
      const i = runsDone++;
      if (i >= total) return;
      const t0 = process.hrtime.bigint();
      let status = 0;
      try {
        const res = await fetch(`${url}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
          body,
        });
        status = res.status;
        await res.arrayBuffer();
      } catch (e) {
        status = -1;
      }
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      latencies.push(ms);
      counts[status] = (counts[status] || 0) + 1;
      if (status === 200) ok++;
    }
  };

  let runsDone = 0;
  const workers = Array.from({ length: concurrency }, () => worker());
  await Promise.all(workers);

  const elapsed = (Date.now() - started) / 1000;
  const sorted = [...latencies].sort((a, b) => a - b);

  console.log('========== Bench Result ==========');
  console.log(`target      : ${url}`);
  console.log(`model       : ${model}  stream=${stream}`);
  console.log(`concurrency : ${concurrency}  requests=${total}`);
  console.log(`elapsed     : ${elapsed.toFixed(2)}s  throughput=${(total / elapsed).toFixed(1)} req/s`);
  console.log(`200         : ${counts[200] ?? 0}`);
  console.log(`429         : ${counts[429] ?? 0}  (限流/配额)`);
  console.log(`4xx/5xx     : ${Object.entries(counts).filter(([s]) => +s >= 400 && +s !== 429).map(([s, c]) => `${s}x${c}`).join(' ') || '无'}`);
  console.log(`net errors  : ${counts[-1] ?? 0}`);
  console.log(`latency p50 = ${percentile(sorted, 50).toFixed(1)}ms  p95 = ${percentile(sorted, 95).toFixed(1)}ms  p99 = ${percentile(sorted, 99).toFixed(1)}ms  max = ${sorted[sorted.length - 1].toFixed(1)}ms`);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});