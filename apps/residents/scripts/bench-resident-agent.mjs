// Load test of `run --driver agent` against the scripted fake chat server (fixed latency, four
// completions and five town commands per opportunity). It measures the runner, the in-process
// agent loop and the engine — wall time, opportunities per second and the run process's peak
// RSS — not cognition; its numbers say nothing about what a real society does.
//
//   node scripts/bench-resident-agent.mjs [--count 300] [--concurrency 100] [--latency-ms 50]
//     [--opportunities N (default: 3 per resident, about one simulated hour in town-v1)]
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { performance } from 'node:perf_hooks';

const { values } = parseArgs({
  options: {
    count: { type: 'string', default: '300' },
    concurrency: { type: 'string', default: '100' },
    'latency-ms': { type: 'string', default: '50' },
    opportunities: { type: 'string' },
    keep: { type: 'boolean', default: false },
  },
});
const count = Number(values.count);
const target = Number(values.opportunities ?? count * 3);
const cli = resolve(import.meta.dirname, '../dist/cli.js');
const root = mkdtempSync(join(tmpdir(), `resident-agent-bench-${count}-`));
const town = join(root, 'town');
const usageFile = join(root, 'usage.json');
const hook = join(root, 'usage-hook.mjs');
// The run process reports its own peak RSS (getrusage) when it exits.
writeFileSync(
  hook,
  `import { writeFileSync } from 'node:fs';\nprocess.on('exit', () => writeFileSync(${JSON.stringify(usageFile)}, JSON.stringify(process.resourceUsage())));\n`,
);
const exec = (args, env = {}, node = []) =>
  new Promise((done) => {
    const child = spawn(process.execPath, [...node, cli, ...args], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('exit', (status) => done({ status, stdout, stderr }));
  });
const fake = spawn(
  process.execPath,
  [resolve(import.meta.dirname, 'fake-chat-provider.mjs'), '--latency-ms', values['latency-ms']],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
try {
  const { url } = JSON.parse(
    await new Promise((resolveLine) => {
      let buffer = '';
      fake.stdout.on('data', (chunk) => {
        buffer += chunk;
        if (buffer.includes('\n')) resolveLine(buffer.slice(0, buffer.indexOf('\n')));
      });
    }),
  );
  const init = await exec(['init', '--root', town, '--count', String(count)]);
  if (init.status !== 0) throw new Error(init.stderr);
  const started = performance.now();
  const run = await exec(
    [
      'run',
      '--root',
      town,
      '--driver',
      'agent',
      '--model',
      'fake/model',
      '--mode',
      'free',
      '--concurrency',
      values.concurrency,
      '--target-opportunities',
      String(target),
      '--timeout',
      '600000',
    ],
    { AIVILIZATION_LLM_ENDPOINT: url, AIVILIZATION_LLM_API_KEY: 'fake-provider-key' },
    ['--import', hook],
  );
  const wallMs = performance.now() - started;
  if (run.status !== 0) throw new Error(run.stderr.slice(-2000));
  const usage = JSON.parse(readFileSync(usageFile, 'utf8'));
  const stats = await (await globalThis.fetch(url.replace(/\/v1$/, '/stats'))).json();
  const times = [...run.stdout.matchAll(/"simulationTime": (\d+)/g)].map((m) => Number(m[1]));
  const traces = readdirSync(join(town, 'agent'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) =>
      readdirSync(join(town, 'agent', entry.name)).map((file) =>
        JSON.parse(readFileSync(join(town, 'agent', entry.name, file), 'utf8')),
      ),
    );
  const elapsed = traces.map((trace) => trace.elapsedMs).sort((a, b) => a - b);
  const quantile = (q) => elapsed[Math.min(elapsed.length - 1, Math.floor(q * elapsed.length))];
  const peakRssMb = usage.maxRSS / 1024;
  console.log(
    JSON.stringify(
      {
        evidenceKind: 'scripted-fake-provider-load-test-not-model-behavior',
        residents: count,
        concurrency: Number(values.concurrency),
        completionLatencyMs: Number(values['latency-ms']),
        // AIVILIZATION_TOWN_REFERENCE=off in the environment compares a run without it.
        townReference: traces.some((trace) => trace.townReference?.digest)
          ? 'on'
          : (traces[0]?.townReference ?? null),
        opportunities: traces.length,
        simulatedMinutes: Math.round((Math.max(...times) - Math.min(...times)) / 60_000),
        wallSeconds: Math.round(wallMs / 100) / 10,
        opportunitiesPerSecond: Math.round((traces.length / (wallMs / 1000)) * 10) / 10,
        completions: stats.completions,
        townCommands: traces.reduce((sum, trace) => sum + trace.usage.townCommands, 0),
        maxConcurrentCompletions: stats.maxActive,
        opportunityWallMs: { p50: quantile(0.5), p90: quantile(0.9), max: elapsed.at(-1) },
        runProcessPeakRssMb: Math.round(peakRssMb),
        runProcessCpuSeconds: Math.round((usage.userCPUTime + usage.systemCPUTime) / 1e5) / 10,
        // Arithmetic only, not measured: one OpenCode 1.18.31 process per slot is about 550 MB.
        openCodeSlotsEstimateMb: Number(values.concurrency) * 550,
      },
      null,
      2,
    ),
  );
} finally {
  fake.kill('SIGTERM');
  if (!values.keep) rmSync(root, { recursive: true, force: true });
}
