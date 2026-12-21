// Slot utilisation of the resident runner under the barrier schedule and under `wake-window-v1`:
// the real `runResidentOpportunities` and `OpenSocietyRuntime`, residents scripted to take model
// time. No model, no network. Each wake sleeps a lognormal latency fitted to the 2026-12-11 48 h
// soak (median 37.5 s, p90 108.6 s per wake, at most the 180 s wake budget), scaled down by --scale, then waits 30–120 simulated
// minutes (`spread`) or exactly 60 (`sync60`). U = slept time / (slots × wall time).
//
//   node scripts/bench-scheduler.mjs [--residents 24,240] [--slots 4,16,32,64] [--hours 6]
//     [--scale 250] [--arms barrier,window30,window30-place,window60] [--dist spread|sync60]
//     [--out FILE]
//
// Arms: `barrier` is a gen1 town (the clock moves only when nobody runs; everyone opens at once);
// `windowL` is the same town founded with gen2 scheduling terms (lookahead L minutes, opening
// spread 60 minutes); `-place` adds holdAtPlace. Every arm runs the same seed and latency stream.
// Wall time per simulated day is reported both as measured and unscaled (× scale), the second
// being what a model with the soak's latency would take; the engine's own time is not scaled, so
// at large scales the unscaled figure slightly overstates it. Evidence class: executable
// pipeline with scripted residents, not a model run.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  COUNTY_TOWN_2024_G2_DEFINITION,
  createTownManifest,
  OpenSocietyRuntime,
} from '@aivilization/worker';
import { runResidentOpportunities } from '../dist/index.js';

const { values } = parseArgs({
  options: {
    residents: { type: 'string', default: '24,240' },
    slots: { type: 'string', default: '4,16,32,64' },
    hours: { type: 'string', default: '6' },
    scale: { type: 'string', default: '250' },
    arms: { type: 'string', default: 'barrier,window30,window30-place,window60' },
    dist: { type: 'string', default: 'spread' },
    out: { type: 'string' },
  },
});
const list = (text) =>
  text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
const SCALE = Number(values.scale);
const HOURS = Number(values.hours);
const MINUTE = 60_000;
const QUANTUM = 5 * MINUTE;
const MEDIAN_MS = 37_500 / SCALE;
const SIGMA = Math.log(108.6 / 37.5) / 1.2816;
const MAX_WAKE_MS = 180_000 / SCALE;

function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}
const normal = (r) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

function armTerms(arm) {
  const match = /^window(\d+)(-place)?$/.exec(arm);
  if (arm === 'barrier') return undefined;
  if (match === null) throw new Error(`unknown arm ${arm}`);
  return {
    version: 'gen2-v1',
    scheduling: {
      wakeWindow: {
        lookaheadMs: Number(match[1]) * MINUTE,
        holdAtPlace: match[2] !== undefined,
        openingSpreadMs: 60 * MINUTE,
      },
    },
  };
}

async function run({ residents, slots, arm, dist }) {
  const root = mkdtempSync(join(tmpdir(), 'bench-scheduler-'));
  const gen2 = armTerms(arm);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: residents,
    initialization: 'settled',
    seed: `bench-scheduler-${residents}`,
    ...(gen2 === undefined
      ? {}
      : { definition: { ...COUNTY_TOWN_2024_G2_DEFINITION, id: `bench-${arm}`, gen2 } }),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  const r = rng(residents * 7919 + (dist === 'spread' ? 1 : 0));
  // One latency and gap stream per resident, drawn in wake order: the same for every arm.
  const streams = new Map();
  const stream = (actorId) => {
    if (!streams.has(actorId)) streams.set(actorId, rng(Math.floor(r() * 2 ** 32)));
    return streams.get(actorId);
  };
  let sleptMs = 0;
  let wakes = 0;
  let maxLead = 0;
  const running = new Map();
  const opening = runtime.state.world.clock.now;
  const t0 = performance.now();
  const elu0 = performance.eventLoopUtilization();
  try {
    const out = await runResidentOpportunities({
      runtime,
      endpoint: 'http://127.0.0.1:1',
      token: () => 'unused',
      directory: () => join(root, 'driver'),
      concurrency: slots,
      timeoutMs: 600_000,
      failure: { kind: 'stop' },
      untilMs: opening + HOURS * 3_600_000,
      createDriver: ({ actorId }) => ({
        id: 'scripted-latency',
        async run({ invoke }) {
          const own = stream(actorId);
          const startedAt = runtime.state.world.clock.now;
          running.set(actorId, startedAt);
          wakes++;
          // The runner's 180 s wake budget caps the tail, as in the soak (its longest wake: 180 s).
          const latency = Math.min(MAX_WAKE_MS, MEDIAN_MS * Math.exp(SIGMA * normal(own)));
          await sleep(latency);
          sleptMs += latency;
          const oldest = Math.min(...running.values());
          maxLead = Math.max(maxLead, runtime.state.world.clock.now - oldest);
          running.delete(actorId);
          const gap = dist === 'sync60' ? 12 : 6 + Math.floor(own() * 19);
          const until =
            Math.ceil((runtime.state.world.clock.now + gap * QUANTUM) / QUANTUM) * QUANTUM;
          const result = await invoke({
            name: 'schedule.wait',
            arguments: { until, summary: '' },
            requestId: `w-${actorId}-${wakes}`,
          });
          if (!result.ok) throw new Error(result.error);
          return { status: 'completed', summary: '' };
        },
      }),
    });
    const wallMs = performance.now() - t0;
    const simHours = (runtime.state.world.clock.now - opening) / 3_600_000;
    return {
      residents,
      slots,
      arm,
      dist,
      status: out.status,
      wakes,
      simHours: +simHours.toFixed(2),
      wallS: +(wallMs / 1000).toFixed(2),
      utilisation: +(sleptMs / (slots * wallMs)).toFixed(3),
      // Share of the wall time the one thread was busy (engine, scheduler, HTTP): at a high
      // scale this, not the schedule, can be what bounds utilisation.
      eventLoopBusy: +performance.eventLoopUtilization(elu0).utilization.toFixed(3),
      meanInFlight: +(sleptMs / wallMs).toFixed(2),
      maxLeadMin: +(maxLead / MINUTE).toFixed(1),
      wakesPerResidentDay: +((wakes / residents) * (24 / simHours)).toFixed(2),
      wallSPerSimDay: +((wallMs / 1000) * (24 / simHours)).toFixed(1),
      unscaledHoursPerSimDay: +(((wallMs / 1000) * (24 / simHours) * SCALE) / 3600).toFixed(2),
      idealHoursPerSimDay: +(((sleptMs / slots) * (24 / simHours) * SCALE) / 3_600_000).toFixed(2),
    };
  } finally {
    runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
}

const rows = [];
for (const residents of list(values.residents).map(Number))
  for (const slots of list(values.slots).map(Number))
    for (const arm of list(values.arms)) {
      const row = await run({ residents, slots, arm, dist: values.dist });
      rows.push(row);
      console.log(JSON.stringify(row));
    }
const report = {
  version: 'scheduler-bench-v1',
  scale: SCALE,
  hours: HOURS,
  dist: values.dist,
  latency: { medianWakeS: 37.5, p90WakeS: 108.6, maxWakeS: 180 },
  rows,
};
if (values.out) writeFileSync(values.out, `${JSON.stringify(report, null, 1)}\n`);
