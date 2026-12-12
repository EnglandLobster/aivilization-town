// The model gateway under a pool smaller than the runner's concurrency (report B, X8): how many
// wakes a 180 s budget would cut short when the budget counts time queued for a slot (the FIFO
// limiter before model-gateway-v1) and when it does not (a wake's budget starts at its slot, and a
// wake in progress is served before new ones). Scripted requests only: each wake makes
// --requests sequential requests of lognormal latency (median 7.4 s, p90 22.4 s as in the
// 2026-12-11 soak), scaled down by --scale. No town, no model.
//
//   node scripts/bench-gateway.mjs [--wakes 400] [--runner 16] [--pool 4] [--requests 5] [--scale 200]
import { parseArgs } from 'node:util';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { createModelGateway } from '@aivilization/llm';

const { values } = parseArgs({
  options: {
    wakes: { type: 'string', default: '400' },
    runner: { type: 'string', default: '16' },
    pool: { type: 'string', default: '4' },
    requests: { type: 'string', default: '5' },
    scale: { type: 'string', default: '200' },
  },
});
const WAKES = Number(values.wakes);
const RUNNER = Number(values.runner);
const POOL = Number(values.pool);
const REQUESTS = Number(values.requests);
const SCALE = Number(values.scale);
const SIGMA = Math.log(22.4 / 7.4) / 1.2816;
const BUDGET_MS = 180_000 / SCALE;
const SOFT_MS = BUDGET_MS * 0.8;

function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

async function arm(kind) {
  const r = rng(42);
  const latencies = Array.from({ length: WAKES * REQUESTS }, () => {
    const z = Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
    return (7_400 / SCALE) * Math.exp(SIGMA * z);
  });
  const gateway = createModelGateway({ maxConcurrent: POOL });
  let next = 0;
  let cursor = 0;
  const wallMs = [];
  const budgetMs = [];
  const worker = async () => {
    while (next < WAKES) {
      next++;
      const startedAt = performance.now();
      let queued = 0;
      for (let step = 0; step < REQUESTS; step++) {
        const latency = latencies[cursor++];
        const asked = performance.now();
        // fifo: one class for every request (the old limiter served arrival order).
        const lease = await gateway.acquire({
          priority: kind === 'fifo' ? 'scheduled' : step === 0 ? 'scheduled' : 'continuation',
        });
        queued += performance.now() - asked;
        await sleep(latency);
        lease.release({ latencyMs: latency, overloaded: false });
      }
      const wall = performance.now() - startedAt;
      wallMs.push(wall);
      budgetMs.push(kind === 'fifo' ? wall : wall - queued);
    }
  };
  const t0 = performance.now();
  await Promise.all(Array.from({ length: RUNNER }, worker));
  const total = performance.now() - t0;
  const sorted = [...wallMs].sort((a, b) => a - b);
  const pct = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * SCALE;
  return {
    arm: kind === 'fifo' ? 'fifo-limiter (budget from wake start)' : 'model-gateway-v1',
    wakes: WAKES,
    runner: RUNNER,
    pool: POOL,
    pastSoftDeadline: +(budgetMs.filter((ms) => ms >= SOFT_MS).length / WAKES).toFixed(3),
    pastHardBudget: +(budgetMs.filter((ms) => ms >= BUDGET_MS).length / WAKES).toFixed(3),
    wakeWallP50S: +(pct(0.5) / 1000).toFixed(1),
    wakeWallP99S: +(pct(0.99) / 1000).toFixed(1),
    totalUnscaledS: +((total * SCALE) / 1000).toFixed(0),
  };
}

for (const kind of ['fifo', 'gateway']) console.log(JSON.stringify(await arm(kind)));
