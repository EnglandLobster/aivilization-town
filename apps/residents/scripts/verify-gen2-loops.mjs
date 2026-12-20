#!/usr/bin/env node
// Deterministic generation-2 life & business loop checker (no LLM required).
//
//   pnpm --filter @aivilization/residents verify:loops [--strict] [--seed S] [--loop ID]
//     [--shard K/N] [--concurrency N] [--timeout-ms MS] [--md OUT] [--json OUT]
//
// Runs scripted residents strictly through generation-2 menus and tools (never `town`/`org`) on a
// real founded `county-g2` town. By default runs loops in parallel across child Node processes with
// an independent per-loop timeout so adding new loops does not hit a monolithic timeout. Always
// fails (exit 1) on any unexpected regression; with `--strict` also fails if any registered known
// gap (`known-gap`) still remains unfixed.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath } from 'node:url';
import {
  formatGen2LoopAuditMarkdown,
  GEN2_LOOP_DEFINITIONS,
  runGen2LoopAudit,
} from '../dist/index.js';

const RESULT_PREFIX = '__GEN2_LOOP_RESULT__';
const argv = process.argv.slice(2);
const flag = (name) => {
  const index = argv.indexOf(name);
  if (index >= 0) return argv[index + 1];
  const prefix = `${name}=`;
  const eq = argv.find((arg) => arg.startsWith(prefix));
  return eq === undefined ? undefined : eq.slice(prefix.length);
};
const strict = argv.includes('--strict');
const workerMode = argv.includes('--worker');
const seed = flag('--seed');
const mdOut = flag('--md');
const jsonOut = flag('--json');
const shardArg = flag('--shard');
const concurrencyArg = flag('--concurrency');
const timeoutArg = flag('--timeout-ms');
const loopIds = argv.flatMap((arg, index) =>
  arg === '--loop' && argv[index + 1] ? [argv[index + 1]] : [],
);

if (workerMode) {
  // Legacy gen2 loop audit exercises historical `affordances.look`/`do` menus explicitly;
  // AI-Native end-to-end default cutover is verified by `aiNativeWorldConsistency.test.ts`.
  process.env.AIVILIZATION_RESIDENT_TOOL_SET ??= 'gen2';
  const report = await runGen2LoopAudit({
    ...(seed === undefined ? {} : { seed }),
    ...(loopIds.length === 0 ? {} : { loopIds }),
  });
  process.stdout.write(`${RESULT_PREFIX}${JSON.stringify(report.results)}\n`);
  process.exit(0);
}

// Each child runs a CPU- and GC-intensive simulation; leaving headroom for V8 GC/JIT threads avoids
// 3-4x tail-latency blowups on small 2-4 vCPU CI runners while keeping 8-way speed on 16-core hosts.
const cpus = Math.max(1, availableParallelism());
const defaultConcurrency = cpus <= 2 ? 1 : cpus <= 4 ? 2 : Math.min(Math.floor(cpus / 2), 8);
const concurrency = Math.max(1, Number(concurrencyArg ?? defaultConcurrency) || defaultConcurrency);
const perLoopTimeoutMs = Math.max(10_000, Number(timeoutArg ?? 360_000) || 360_000);

const heavyRank = (loop) => {
  if (
    loop.id === 'fiscal.sector-tax-and-subsidy' ||
    loop.id === 'fiscal.utility-metering-billing-rationing-and-mood' ||
    loop.id === 'fiscal.state-owned-household-utility-billing' ||
    loop.id === 'retail.seasonal-visitors-stay-and-eat' ||
    loop.id === 'household.dependents-alive-seven-days' ||
    loop.id.includes('migrant-rent-monthly') ||
    loop.id.includes('naturalization')
  ) {
    return 0;
  }
  if ((loop.count ?? 40) > 40 || loop.id.startsWith('w3.') || loop.id.startsWith('fiscal.')) {
    return 1;
  }
  return 2;
};

let selected =
  loopIds.length === 0
    ? GEN2_LOOP_DEFINITIONS
    : GEN2_LOOP_DEFINITIONS.filter((loop) => loopIds.includes(loop.id));

if (shardArg !== undefined) {
  const match = /^(\d+)\/(\d+)$/.exec(shardArg);
  if (match === null) {
    console.error(`Invalid --shard value: ${shardArg} (expected K/N, e.g. 1/2)`);
    process.exit(2);
  }
  const shardIndex = Number(match[1]);
  const shardCount = Number(match[2]);
  if (shardIndex < 1 || shardCount < 1 || shardIndex > shardCount) {
    console.error(`Invalid --shard range: ${shardArg}`);
    process.exit(2);
  }
  // Distribute heavy and light loops evenly across shards while keeping catalog order inside each.
  const ranked = selected
    .map((loop, index) => ({ loop, index, rank: heavyRank(loop) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index);
  const picked = new Set(
    ranked.filter((_, pos) => pos % shardCount === shardIndex - 1).map((entry) => entry.index),
  );
  selected = selected.filter((_, index) => picked.has(index));
}

const scriptPath = fileURLToPath(import.meta.url);

function runSingleLoopInChild(loop) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const args = [scriptPath, '--worker', '--loop', loop.id];
    if (seed !== undefined) args.push('--seed', seed);
    const child = spawn(process.execPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      resolve({
        result: {
          id: loop.id,
          domain: loop.domain,
          title: loop.title,
          role: loop.role,
          outcome: 'failed',
          brokenAtStep: 'timeout',
          reason: `per-loop-timeout-${perLoopTimeoutMs}ms`,
          steps: [],
        },
        elapsedMs: Date.now() - startedAt,
      });
    }, perLoopTimeoutMs);
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        result: {
          id: loop.id,
          domain: loop.domain,
          title: loop.title,
          role: loop.role,
          outcome: 'failed',
          brokenAtStep: 'spawn-error',
          reason: error.message,
          steps: [],
        },
        elapsedMs: Date.now() - startedAt,
      });
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const line = stdout.split('\n').findLast((entry) => entry.startsWith(RESULT_PREFIX));
      if (code === 0 && line !== undefined) {
        try {
          const parsed = JSON.parse(line.slice(RESULT_PREFIX.length));
          if (Array.isArray(parsed) && parsed.length === 1) {
            resolve({ result: parsed[0], elapsedMs: Date.now() - startedAt });
            return;
          }
        } catch {
          // Fall through to failure record below.
        }
      }
      resolve({
        result: {
          id: loop.id,
          domain: loop.domain,
          title: loop.title,
          role: loop.role,
          outcome: 'failed',
          brokenAtStep: 'worker-exit',
          reason: `exit=${code ?? 'null'} signal=${signal ?? 'none'}${stderr.trim() ? `: ${stderr.trim().slice(0, 300)}` : ''}`,
          steps: [],
        },
        elapsedMs: Date.now() - startedAt,
      });
    });
  });
}

async function runParallel(loops) {
  const results = new Array(loops.length);
  const timings = [];
  // Schedule heavier multi-day / larger-town loops first (LPT) so they do not sit at the tail
  // while other worker slots go idle; results are still stored in original catalog order.
  const order = loops
    .map((loop, index) => ({ loop, index, rank: heavyRank(loop) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index);
  let nextPos = 0;
  const workerCount = Math.min(concurrency, loops.length);
  console.error(
    `[verify-gen2-loops] cpus=${cpus} concurrency=${workerCount} timeoutMs=${perLoopTimeoutMs} loops=${loops.length}${shardArg === undefined ? '' : ` shard=${shardArg}`}`,
  );
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const pos = nextPos++;
        if (pos >= order.length) return;
        const { loop, index } = order[pos];
        const { result, elapsedMs } = await runSingleLoopInChild(loop);
        results[index] = result;
        timings.push({ id: loop.id, elapsedMs });
      }
    }),
  );
  const slowest = timings
    .sort((a, b) => b.elapsedMs - a.elapsedMs)
    .slice(0, 5)
    .map((t) => `${t.id}=${Math.round(t.elapsedMs / 1000)}s`)
    .join(', ');
  console.error(`[verify-gen2-loops] slowest: ${slowest}`);
  return {
    profile: 'county-g2',
    seed: seed ?? 'loop-audit-s0',
    total: results.length,
    passed: results.filter((r) => r.outcome === 'passed').length,
    knownGaps: results.filter((r) => r.outcome === 'known-gap').length,
    fixedGaps: results.filter((r) => r.outcome === 'fixed-gap').length,
    failed: results.filter((r) => r.outcome === 'failed').length,
    results,
  };
}

// Keep child-process memory/timeout isolation whenever running multiple loops, even at concurrency=1.
const report =
  selected.length <= 1
    ? await runGen2LoopAudit({
        ...(seed === undefined ? {} : { seed }),
        ...(loopIds.length === 0 ? {} : { loopIds }),
      })
    : await runParallel(selected);

const md = formatGen2LoopAuditMarkdown(report);
if (mdOut !== undefined) writeFileSync(mdOut, md);
else console.log(md);

if (jsonOut !== undefined) writeFileSync(jsonOut, JSON.stringify(report, null, 2));

if (report.failed > 0) {
  console.error(`\nFAIL: ${report.failed} unexpected loop failure(s).`);
  process.exit(1);
}
if (strict && report.knownGaps > 0) {
  console.error(`\nSTRICT FAIL: ${report.knownGaps} registered known gap(s) still open.`);
  process.exit(1);
}
if (report.fixedGaps > 0) {
  console.log(
    `\nNOTICE: ${report.fixedGaps} registered gap(s) now pass — remove them from KNOWN_GEN2_LOOP_GAPS to enforce as strict regression gates.`,
  );
}
