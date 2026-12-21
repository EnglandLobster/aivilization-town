// Scripted load test of the open-society runtime: no model, no network. Residents take turns
// through the same runtime calls a real run makes (beginTurn, context, invoke, finishTurn,
// advanceTime), in rounds chosen by the same scheduler (planResidentRound) as `run`, so it
// measures the engine, the journal and the schedule, not cognition. It is an executable pipeline
// for mechanism work; its numbers say nothing about what a real society does.
//
// Output: `scale-bench-v2` JSON with three ledgers (see `scaleBenchLedger.mjs`):
//   brain   — wakes per resident per simulated day and their reason families, measured by the
//             real scheduler under the `--life` interrupt policy and a scripted social load; the
//             request count is the one field no script can measure, so it is wakes × a
//             requests-per-wake divisor measured on a real run and is labelled `extrapolated`.
//   events  — commits, durable events, journal bytes and commit size per resident-day.
//   compute — step/commit latency percentiles, founding time, genesis replay and snapshot replay,
//             and memory peaks.
//
//   node --expose-gc scripts/bench-scale.mjs --count 50 --days 1 [--life] [--profile town-v2]
//     [--breakdown] [--concurrency N (default: everyone due at once)]
//     [--wake-grid off|QUANTUM_MS (default: profile)] [--verify (time verify-journal on the town)]
//     [--resident-memory (resident-memory-v1 context; residents also write notes)]
//     [--addressed-wake (resident-addressed-wake-v1 on top of the profile)]
//     [--grow-to N --arrivals-per-day K [--districts D]] (resident-immigration-v1: start with --count,
//     newcomers arrive once a simulated day up to N residents; D districts of room, default enough for N)
//     [--vitality (resident-vitality-v1: bodies can die; residents then also eat, buying Apples when out)]
//     [--messages-per-day R] [--face-to-face-per-day R] [--orders-per-day R] (scripted social load)
//     [--requests-per-wake N] (default: the Town G measured divisor; requests stay `extrapolated`)
//     [--no-genesis] (skip the full replay from genesis) [--out FILE] [--label TEXT]
//     [--engine w2a-s2|scale-engine-v2|scale-engine-v3] (RFC W4 §10, W5 §7.1: which engine
//     computes the town; same bytes) [--engine-off SWITCH,...] (v3 switches turned off, for A/B)
//     [--rss-abort-mb N] (abort, recorded as a failure, once resident memory passes N MB)
//     [--w4-brain] (metro-v4: found with w4.brain: heterogeneous-brain-v1 + scale-engine-v2 terms)
//     [--hours H] (simulate H hours instead of --days)
//
// Per simulated day it reports turn bookkeeping and invoke cost, the size of the in-memory state
// (as snapshot JSON), the newest snapshot file and, with --expose-gc, the heap after a collection.
import { execSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { cpus, release, tmpdir, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { performance } from 'node:perf_hooks';
import { RESIDENT_MEMORY_POLICY } from '@aivilization/agent-runtime';
import {
  createTownManifest,
  digest,
  OpenSocietyRuntime,
  planResidentRound,
  postRoundAdvanceMs,
  residentIds,
  COUNTY_TOWN_2024_G2_DEFINITION,
  townV2LifeFeatures,
  verifyOpenSocietyJournal,
} from '@aivilization/worker';
import {
  buildBrainLedger,
  buildComputeLedger,
  buildEventLedger,
  eventCount,
  eventFamilies,
  SCALE_BENCH_EVIDENCE,
  SCALE_BENCH_SCHEMA_VERSION,
  TOWN_G_REQUESTS_PER_WAKE,
  TOWN_G_REQUESTS_PER_WAKE_SOURCE,
} from './scaleBenchLedger.mjs';

const { values } = parseArgs({
  options: {
    count: { type: 'string', default: '8' },
    days: { type: 'string', default: '1' },
    profile: { type: 'string', default: 'town-interdependent-v1' },
    life: { type: 'boolean', default: false },
    breakdown: { type: 'boolean', default: false },
    concurrency: { type: 'string' },
    'wake-grid': { type: 'string' },
    verify: { type: 'boolean', default: false },
    'resident-memory': { type: 'boolean', default: false },
    'addressed-wake': { type: 'boolean', default: false },
    'grow-to': { type: 'string' },
    'arrivals-per-day': { type: 'string' },
    districts: { type: 'string' },
    vitality: { type: 'boolean', default: false },
    'messages-per-day': { type: 'string', default: '2' },
    'face-to-face-per-day': { type: 'string' },
    'orders-per-day': { type: 'string', default: '0.5' },
    'requests-per-wake': { type: 'string' },
    'no-genesis': { type: 'boolean', default: false },
    // journal-group-commit-v1: one fsync per round window instead of one per commit.
    'group-commit': { type: 'boolean', default: false },
    // Request IDs from a counter instead of randomUUID, so two builds of the same run produce the
    // same journal and can be compared by their final hash and state digest (paired A/B checks).
    'seeded-ids': { type: 'boolean', default: false },
    out: { type: 'string' },
    label: { type: 'string' },
    // A definition-declared town bound (scale.capacity); absent keeps the v0 bound of 2,000.
    capacity: { type: 'string' },
    engine: { type: 'string' },
    'engine-off': { type: 'string' },
    'rss-abort-mb': { type: 'string' },
    'w4-brain': { type: 'boolean', default: false },
    hours: { type: 'string' },
    // Start the clock at this simulated hour of the first day (e.g. 6 for an 06:00–12:00 window).
    'start-hour': { type: 'string' },
    // Stop the measured window early (gracefully, recorded as `stoppedEarly`) after this many wall
    // seconds; progress lines go to stderr once a wall minute.
    'max-wall-seconds': { type: 'string' },
  },
});
const count = Number(values.count);
// An interrupted run (SIGINT) exits normally, so a --cpu-prof profile of it is still written.
process.on('SIGINT', () => {
  console.error(JSON.stringify({ interrupted: 'SIGINT' }));
  process.exit(130);
});
let seededId = 0;
const requestId = values['seeded-ids']
  ? () => `00000000-0000-4000-8000-${String(++seededId).padStart(12, '0')}`
  : randomUUID;
const simDays = values.hours === undefined ? Number(values.days) : Number(values.hours) / 24;
const engine = values.engine;
if (
  engine !== undefined &&
  engine !== 'w2a-s2' &&
  engine !== 'scale-engine-v2' &&
  engine !== 'scale-engine-v3'
)
  throw new Error('--engine must be w2a-s2, scale-engine-v2 or scale-engine-v3');
// RFC W5 §7.1: single v3 switches off for an A/B of one switch (`--engine-off previewScope,dueIndexes`).
const engineOff = (values['engine-off'] ?? '').split(',').filter(Boolean);
const engineSwitches = Object.fromEntries(engineOff.map((name) => [name, false]));
const storage =
  engine === undefined ? undefined : { engine, ...(engineOff.length ? { engineSwitches } : {}) };
const rssAbortMb =
  values['rss-abort-mb'] === undefined ? undefined : Number(values['rss-abort-mb']);
// A controlled run above the v0 bound must come from a definition that declares the capacity:
// the manifest refuses the count otherwise (RFC W1 D15).
const capacity = values.capacity === undefined ? undefined : Number(values.capacity);
const metro = values.profile === 'metro-v4';
// --w4-brain: the metro definition with block Ⅲ's terms mounted (the values of the content clause
// `METRO_V4_BRAIN_TERMS`, which W4.F mounts on the canonical slice).
const METRO_V4_BRAIN_TERMS = {
  brainTiers: {
    version: 'heterogeneous-brain-v1',
    tierAShareCapBps: 1000,
    significantEventWindowHours: 24,
    tierCQuietDays: 3,
    largeTradeShareBps: 2000,
    healthThreshold: 30,
    organisationSeatEmployees: 3,
    tierBInterruptLatencyMinutes: 60,
  },
  scaleEngine: {
    version: 'scale-engine-v2',
    lineageInPlaceWrites: true,
    prefetchPreCommitReads: true,
    readOnlyPreviewOverlay: true,
    wakeMinHeap: true,
    partitionedPlaceIndex: true,
    dueEntityCadences: true,
  },
};
// The profile founds its own definition, so the terms are applied to the founded manifest the way
// founding with them would: the policy's brainTiers and the manifest's scaleEnginePolicy.
const withW4Brain = (manifest) => {
  if (!values['w4-brain']) return manifest;
  // W4.F: the published metro definition already carries the brain clause; founding chose it.
  if ((manifest.enabledW4Features ?? []).includes('heterogeneous-brain-v1')) return manifest;
  const t = METRO_V4_BRAIN_TERMS.brainTiers;
  return {
    ...manifest,
    enabledW4Features: ['heterogeneous-brain-v1', 'scale-engine-v2'],
    scaleEnginePolicy: METRO_V4_BRAIN_TERMS.scaleEngine,
    policy: {
      ...manifest.policy,
      brainTiers: {
        version: 'heterogeneous-brain-v1',
        tierAShareCapBps: t.tierAShareCapBps,
        significantEventWindowHours: t.significantEventWindowHours,
        tierCQuietDays: t.tierCQuietDays,
        tierBInterruptLatencyMs: t.tierBInterruptLatencyMinutes * 60_000,
        largeTradeShareBps: t.largeTradeShareBps,
        healthThreshold: t.healthThreshold,
        organisationSeatEmployees: t.organisationSeatEmployees,
      },
    },
  };
};
const definition = metro
  ? undefined
  : capacity === undefined
    ? undefined
    : {
        ...COUNTY_TOWN_2024_G2_DEFINITION,
        scale: {
          ...(COUNTY_TOWN_2024_G2_DEFINITION.scale ?? {}),
          capacity: {
            districtMaxResidents: Math.min(capacity, 200),
            townMaxResidents: capacity,
          },
        },
      };
const growTo = values['grow-to'] === undefined ? undefined : Number(values['grow-to']);
// Room to grow: town-districts-v1 has 100 homes per district.
const districts =
  values.districts !== undefined
    ? Number(values.districts)
    : growTo === undefined
      ? undefined
      : Math.max(Math.ceil(count / 40), Math.ceil(growTo / 100));
const concurrency = Number(values.concurrency ?? growTo ?? count);
const messagesPerDay = Number(values['messages-per-day']);
const faceToFacePerDay = Number(values['face-to-face-per-day'] ?? (values.life ? '2' : '0'));
const ordersPerDay = Number(values['orders-per-day']);
const requestsPerWake = Number(values['requests-per-wake'] ?? TOWN_G_REQUESTS_PER_WAKE);
const requestsPerWakeSource =
  values['requests-per-wake'] === undefined
    ? TOWN_G_REQUESTS_PER_WAKE_SOURCE
    : 'operator-supplied divisor (--requests-per-wake)';
const root = mkdtempSync(join(tmpdir(), `town-bench-${count}-`));
const dirBytes = (dir) =>
  readdirSync(dir, { withFileTypes: true }).reduce(
    (sum, entry) =>
      sum +
      (entry.isDirectory()
        ? dirBytes(join(dir, entry.name))
        : statSync(join(dir, entry.name)).size),
    0,
  );
const journalBytes = (dir) => {
  const active = join(dir, 'journal.jsonl');
  let total = existsSync(active) ? statSync(active).size : 0;
  const segments = join(dir, 'journal-segments');
  if (existsSync(segments))
    total += readdirSync(segments).reduce(
      (sum, name) => sum + statSync(join(segments, name)).size,
      0,
    );
  return total;
};
const round = (value) => Math.round(value * 10) / 10;
const newestSnapshotBytes = (dir) => {
  try {
    const names = readdirSync(join(dir, 'journal-snapshots')).filter((n) => n.endsWith('.json'));
    return names.length ? statSync(join(dir, 'journal-snapshots', names.sort().at(-1))).size : 0;
  } catch {
    return 0;
  }
};
const gitCommit = () => {
  try {
    return execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
  } catch {
    return undefined;
  }
};
const machine = () => ({
  cpu: cpus()[0]?.model ?? 'unknown',
  cores: cpus().length,
  memoryGB: Math.round(totalmem() / 1e9),
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  os: release(),
});
try {
  const foundingStart = performance.now();
  const created = createTownManifest({
    profile: values.profile,
    count,
    initialization: 'settled',
    ...(definition === undefined ? {} : { definition }),
    ...(values.life
      ? { ...townV2LifeFeatures(districts ?? 1), publicRegistries: true, marketStreet: true }
      : {}),
    ...(districts === undefined ? {} : { districts }),
    ...(values.vitality ? { vitality: true } : {}),
    ...(values['group-commit'] ? { journalGroupCommit: true } : {}),
    ...(growTo === undefined
      ? {}
      : {
          immigration: {
            maxArrivalsPerInterval: Number(values['arrivals-per-day'] ?? growTo),
            maxPopulation: growTo,
          },
        }),
  });
  const manifestMs = performance.now() - foundingStart;
  // Compare schedules on the same town: without the grid (historical) or with another quantum.
  const grid = values['wake-grid'];
  const policy = { ...created.policy };
  if (grid !== undefined) delete policy.wakeGrid;
  if (grid !== undefined && grid !== 'off')
    policy.wakeGrid = { version: 'resident-wake-grid-v1', quantumMs: Number(grid) };
  // resident-memory-v1 (off in the profiles): notebook context; residents also keep notes below.
  if (values['resident-memory']) policy.memory = RESIDENT_MEMORY_POLICY;
  if (values['addressed-wake'])
    policy.addressedWake = { version: 'resident-addressed-wake-v1', maxAddressees: 8 };
  const manifest = withW4Brain({ ...created, policy });
  const openStart = performance.now();
  let runtime = new OpenSocietyRuntime(root, manifest, storage);
  const openMs = performance.now() - openStart;
  // Everyone in town now; newcomers join when they arrive.
  let ids = residentIds(runtime.state);
  const locations = Object.keys(manifest.initialWorld.locations);
  // Residents move within their home district (town-districts-v1 suffixes IDs with -dNN) and
  // study only at a course location, going to their district's school first.
  const districtOf = (locationId) => /-d\d+$/.exec(locationId ?? '')?.[0] ?? '';
  const localPlaces = (actorId) =>
    locations.filter(
      (id) =>
        districtOf(id) === districtOf(runtime.state.world.agents[actorId].residenceLocationId),
    );
  const isSchool = (id) => manifest.initialWorld.locations[id]?.kind === 'education';
  // --start-hour: move the clock to that hour of the first day before the measured window (one
  // advance, nobody acting), so a short window can cover a morning peak. Reported, not timed.
  let preRollMs = 0;
  if (values['start-hour'] !== undefined) {
    const preRollStart = performance.now();
    const target = runtime.state.world.clock.now + Number(values['start-hour']) * 3_600_000;
    while (runtime.state.world.clock.now < target) {
      const step = Math.min(target - runtime.state.world.clock.now, 3_600_000);
      const advanced = runtime.advanceTime(step, requestId());
      if (!advanced.ok) throw new Error(advanced.error);
    }
    preRollMs = performance.now() - preRollStart;
  }
  const start = runtime.state.world.clock.now;
  const end = start + simDays * 86_400_000;
  const spent = { invoke: 0, advance: 0, begin: 0, finish: 0, context: 0 };
  const calls = { invoke: 0, advance: 0, contextBytes: 0 };
  const refusals = {};
  // Every latency sample is kept: the ledgers report nearest-rank percentiles, not just means.
  const samples = {
    invoke: [],
    advance: [],
    beginTurn: [],
    finishTurn: [],
    context: [],
    commit: [],
  };
  // Commits are counted from the journal itself (the wrapper below), so the event ledger does not
  // depend on a second full read of a large journal. Capabilities and event families come from the
  // effects the commit carried.
  const commitStats = { commits: 0, events: 0, capabilities: {}, eventTypes: {} };
  const journal = runtime.journal;
  const originalCommit = journal.commit;
  journal.commit = function commit(input) {
    const from = performance.now();
    const result = originalCommit.call(this, input);
    samples.commit.push(performance.now() - from);
    commitStats.commits++;
    commitStats.events += eventCount(input.effects);
    commitStats.capabilities[input.capability] =
      (commitStats.capabilities[input.capability] ?? 0) + 1;
    for (const family of eventFamilies(input.effects))
      commitStats.eventTypes[family] = (commitStats.eventTypes[family] ?? 0) + 1;
    for (const event of input.effects.worldEvents ?? [])
      commitStats.eventTypes[`world:${event.type}`] =
        (commitStats.eventTypes[`world:${event.type}`] ?? 0) + 1;
    return result;
  };
  const timed = (key, action) => {
    const from = performance.now();
    const result = action();
    spent[key] += performance.now() - from;
    return result;
  };
  // Turn bookkeeping (beginTurn + finishTurn), invoke cost and state size per simulated day, to see
  // whether any of them grows with the town's age.
  const byDay = [];
  const peak = { heapMB: 0, rssMB: 0 };
  const sampleMemory = () => {
    const usage = process.memoryUsage();
    peak.heapMB = Math.max(peak.heapMB, usage.heapUsed / 1e6);
    peak.rssMB = Math.max(peak.rssMB, usage.rss / 1e6);
    // RFC W4 §10 safety line: stop on our own before the host is at risk; recorded as a failure.
    if (rssAbortMb !== undefined && usage.rss / 1e6 > rssAbortMb) {
      console.error(
        JSON.stringify({
          aborted: 'rss-abort',
          rssMB: Math.round(usage.rss / 1e6),
          limitMB: rssAbortMb,
          simulationTime: runtime.state.world.clock.now,
        }),
      );
      process.exit(3);
    }
  };
  const dayOf = (now) => {
    const index = Math.floor((now - start) / 86_400_000);
    if (byDay[index] === undefined) {
      globalThis.gc?.();
      sampleMemory();
      byDay[index] = {
        ms: 0,
        turns: 0,
        invokeMs: 0,
        invokes: 0,
        // At the start of the day: everything the town remembers so far.
        stateMB: round(JSON.stringify(runtime.state).length / 1e6),
        snapshotMB: round(newestSnapshotBytes(root) / 1e6),
        heapMB: Math.round(process.memoryUsage().heapUsed / 1e6),
        // The living (resident-vitality-v1: the dead no longer count).
        population: Object.keys(runtime.state.world.agents).length,
      };
    }
    return byDay[index];
  };
  const call = (actorId, name, args) => {
    calls.invoke++;
    const from = performance.now();
    const result = timed('invoke', () =>
      runtime.invoke(actorId, { name, arguments: args, requestId: requestId() }),
    );
    samples.invoke.push(performance.now() - from);
    const day = dayOf(runtime.state.world.clock.now);
    day.invokeMs += performance.now() - from;
    day.invokes++;
    if (!result.ok)
      refusals[`${name}:${result.error}`] = (refusals[`${name}:${result.error}`] ?? 0) + 1;
    return result;
  };
  const revisions = new Map();
  const note = (actorId, key, kind, statement, people) => {
    const id = `${actorId}/${key}`;
    const expectedRevision = revisions.get(id) ?? 0;
    call(actorId, 'cognition.update', {
      key,
      kind,
      statement,
      confidence: 0.7,
      evidenceIds: [],
      expectedRevision,
      active: true,
      ...(people ? { people } : {}),
    });
    revisions.set(id, expectedRevision + 1);
  };
  // Scripted social load. Rates are per resident per simulated day and scheduled at a quarter of
  // the first interval, so a 1-day run at rate 2 sends two messages, not a burst at midnight. Each
  // kind is attempted at most once per turn.
  const loadState = new Map();
  const loadOf = (actorId) => {
    let state = loadState.get(actorId);
    if (state === undefined) {
      state = {
        messageAt: messagesPerDay > 0 ? start + 86_400_000 / (4 * messagesPerDay) : Infinity,
        faceAt: faceToFacePerDay > 0 ? start + 86_400_000 / (4 * faceToFacePerDay) : Infinity,
        orderAt: ordersPerDay > 0 ? start + 86_400_000 / (4 * ordersPerDay) : Infinity,
      };
      loadState.set(actorId, state);
    }
    return state;
  };
  const socialLoad = {
    rates: {
      messagesPerResidentDay: messagesPerDay,
      faceToFacePerResidentDay: faceToFacePerDay,
      marketOrdersPerResidentDay: ordersPerDay,
    },
    attempts: { messages: 0, faceToFace: 0, marketOrders: 0 },
    sent: { messages: 0, faceToFace: 0, marketOrders: 0 },
    skippedNoOneNearby: 0,
    refusals: {},
  };
  const loadRefusal = (kind, error) =>
    (socialLoad.refusals[`${kind}:${error}`] = (socialLoad.refusals[`${kind}:${error}`] ?? 0) + 1);
  const runSocialLoad = (actorId, turn) => {
    const body = runtime.state.world.agents[actorId];
    if (body === undefined) return;
    const now = runtime.state.world.clock.now;
    const load = loadOf(actorId);
    const recipientId = ids[(ids.indexOf(actorId) + 1 + (turn % 7)) % ids.length];
    if (load.messageAt <= now) {
      load.messageAt += 86_400_000 / messagesPerDay;
      socialLoad.attempts.messages++;
      const result = call(actorId, 'messages.send', {
        recipientId,
        content: 'How is the harvest going today? '.repeat(4),
      });
      if (result.ok) socialLoad.sent.messages++;
      else loadRefusal('message', result.error);
    }
    if (load.faceAt <= now) {
      load.faceAt += 86_400_000 / faceToFacePerDay;
      socialLoad.attempts.faceToFace++;
      const here = Object.values(runtime.state.world.agents)
        .filter(
          (other) =>
            other.agentId !== actorId &&
            other.locationId !== null &&
            other.locationId === body.locationId &&
            runtime.state.world.transitByAgent?.[other.agentId] === undefined,
        )
        .map((other) => other.agentId)
        .sort();
      if (here.length === 0) socialLoad.skippedNoOneNearby++;
      else {
        const result = call(actorId, 'nearby.speak', {
          recipientIds: [here[turn % here.length]],
          content: 'Do you have a moment to talk about the harvest?',
        });
        if (result.ok) socialLoad.sent.faceToFace++;
        else loadRefusal('face-to-face', result.error);
      }
    }
    if (load.orderAt <= now) {
      load.orderAt += 86_400_000 / ordersPerDay;
      socialLoad.attempts.marketOrders++;
      const result = call(actorId, 'world.trade', {
        commodityName: 'Apple',
        quantity: 1,
        side: 'buy',
      });
      if (result.ok) socialLoad.sent.marketOrders++;
      else loadRefusal('market-order', result.error);
    }
  };
  let residentDays = 0;
  const advance = (deltaMs) => {
    calls.advance++;
    const from = runtime.state.world.clock.now;
    const people = Object.keys(runtime.state.world.agents).length;
    const advanceFrom = performance.now();
    const advanced = timed('advance', () => runtime.advanceTime(deltaMs, requestId()));
    samples.advance.push(performance.now() - advanceFrom);
    residentDays += (people * (runtime.state.world.clock.now - from)) / 86_400_000;
    if (!advanced.ok) throw new Error(advanced.error);
  };
  let turns = 0;
  const wakeReasons = [];
  const rounds = { count: 0, due: 0, maxDue: 0 };
  const wallStart = performance.now();
  const maxWallMs =
    values['max-wall-seconds'] === undefined ? Infinity : Number(values['max-wall-seconds']) * 1000;
  let stoppedEarly = false;
  let lastProgress = performance.now();
  while (runtime.state.world.clock.now < end) {
    if (performance.now() - lastProgress > 60_000) {
      lastProgress = performance.now();
      const usage = process.memoryUsage();
      console.error(
        JSON.stringify({
          progress: true,
          wallSeconds: Math.round((performance.now() - wallStart) / 1000),
          simulatedHours: round((runtime.state.world.clock.now - start) / 3_600_000),
          commits: commitStats.commits,
          rssMB: Math.round(usage.rss / 1e6),
          heapMB: Math.round(usage.heapUsed / 1e6),
        }),
      );
    }
    if (performance.now() - wallStart > maxWallMs) {
      stoppedEarly = true;
      break;
    }
    const plan = planResidentRound(runtime.state, runtime.manifest.policy, concurrency);
    if (plan.kind === 'idle') break;
    if (plan.kind === 'advance') {
      advance(plan.deltaMs);
      continue;
    }
    if (ids.length !== Object.keys(runtime.state.residents).length)
      ids = residentIds(runtime.state);
    rounds.count++;
    rounds.due += plan.due;
    rounds.maxDue = Math.max(rounds.maxDue, plan.due);
    const now = runtime.state.world.clock.now;
    const day = dayOf(now);
    const bookkeeping = (action) => {
      const from = performance.now();
      action();
      day.ms += performance.now() - from;
    };
    // One round is the tool-call window: everyone due begins, acts and finishes before the script
    // uses any of it, so journal-group-commit-v1 can sync the whole window with one fsync.
    const actRound = () => {
      // Everyone in the round begins on the same world, then acts, then finishes (as in `run`).
      for (const actorId of plan.actorIds) {
        bookkeeping(() => {
          const from = performance.now();
          const turn = timed('begin', () => runtime.beginTurn(actorId));
          samples.beginTurn.push(performance.now() - from);
          wakeReasons.push(turn.reason);
        });
        const contextFrom = performance.now();
        calls.contextBytes += JSON.stringify(
          timed('context', () => runtime.context(actorId)),
        ).length;
        samples.context.push(performance.now() - contextFrom);
      }
      const hour = Math.floor(((now - start) / 3_600_000) % 24);
      for (const actorId of plan.actorIds) {
        const turn = turns++;
        day.turns++;
        call(actorId, 'world.observe', { view: 'self' });
        call(actorId, 'world.observe', { view: 'location' });
        runSocialLoad(actorId, turn);
        // With resident memory, a note about whoever they wrote to, and now and then the self page.
        const recipientId = ids[(ids.indexOf(actorId) + 1 + (turn % 7)) % ids.length];
        if (values['resident-memory'] && turn % 5 === 0) {
          note(
            actorId,
            `about-${recipientId}`,
            'note',
            `${recipientId} and the harvest\n${'Asked how the harvest goes. '.repeat(8)}`,
            [recipientId],
          );
          if (turn % 20 === 0)
            note(
              actorId,
              'self',
              'self',
              `Who I am\n${'I farm, I study, I ask my neighbours. '.repeat(10)}`,
            );
        }
        const body = runtime.state.world.agents[actorId];
        const here = body.locationId;
        const local = localPlaces(actorId).filter((id) => id !== here);
        // With vitality a body that never eats dies; these residents eat when hungry.
        if (values.vitality && body.physiology.satiety < 60) {
          if ((body.inventory.Apple ?? 0) >= 1)
            call(actorId, 'world.eat', { commodityName: 'Apple', quantity: 1 });
          else call(actorId, 'world.trade', { commodityName: 'Apple', quantity: 4, side: 'buy' });
        } else if (hour >= 22 || hour < 6)
          call(actorId, 'world.sleep', { durationSeconds: 6 * 3600 });
        else if (turn % 2 === 0)
          call(actorId, 'world.move', { targetLocationId: local[turn % local.length] });
        else if (isSchool(here)) call(actorId, 'world.study', { durationSeconds: 3600 });
        else call(actorId, 'world.move', { targetLocationId: local.find(isSchool) });
      }
      for (const actorId of plan.actorIds)
        bookkeeping(() => {
          const from = performance.now();
          timed('finish', () => runtime.finishTurn(actorId, { summary: 'scripted' }));
          samples.finishTurn.push(performance.now() - from);
        });
    };
    if (values['group-commit']) runtime.runInCommitGroup(actRound);
    else actRound();
    sampleMemory();
    const cadence = postRoundAdvanceMs(runtime.manifest.policy);
    if (cadence !== undefined) advance(cadence);
  }
  const wallMs = performance.now() - wallStart;
  // Phases after the measured window go to stderr, so a long replay is visible while it runs.
  const phase = (name) =>
    console.error(
      JSON.stringify({ phase: name, wallSeconds: round((performance.now() - wallStart) / 1000) }),
    );
  phase('measured');
  ids = residentIds(runtime.state);
  const simulated = (runtime.state.world.clock.now - start) / 86_400_000;
  globalThis.gc?.();
  sampleMemory();
  const heapMB = Math.round(process.memoryUsage().heapUsed / 1e6);
  const stateMB = round(JSON.stringify(runtime.state).length / 1e6);
  const breakdown = {};
  if (values.breakdown)
    for (let sequence = 1; sequence <= commitStats.commits; sequence += 500)
      for (const commit of runtime.journal.readCommits(sequence, 500)) {
        const bytes = JSON.stringify(commit).length;
        (breakdown[commit.capability] ??= { commits: 0, bytes: 0 }).commits++;
        breakdown[commit.capability].bytes += bytes;
        for (const event of commit.worldEvents ?? []) {
          const key = `event:${event.type}`;
          (breakdown[key] ??= { commits: 0, bytes: 0 }).commits++;
          breakdown[key].bytes += JSON.stringify(event).length;
        }
      }
  // What the in-memory state is made of (top-level and world parts), in MB of snapshot JSON.
  const sizes = (value) =>
    Object.fromEntries(
      Object.entries(value)
        .map(([key, part]) => [key, round(JSON.stringify(part ?? null).length / 1e6)])
        .filter(([, mb]) => mb >= 0.05)
        .sort(([, x], [, y]) => y - x),
    );
  const stateBreakdown = values.breakdown
    ? { ...sizes(runtime.state), world: sizes(runtime.state.world) }
    : undefined;
  const journalFsyncs = runtime.journal.fsyncCount;
  // The whole journal is hash-chained, so its last hash names every committed byte; the state
  // digest names the live state. Equal pairs mean two builds committed the identical run.
  const finalDigests = {
    journalLastHash: runtime.journal.headHash,
    stateDigest: digest(runtime.state),
    // Key order included: the bytes a snapshot of this state would hold (snapshots use JSON order).
    stateJsonSha256: createHash('sha256').update(JSON.stringify(runtime.state)).digest('hex'),
  };
  const groupCommit = runtime.journal.groupCommit;
  runtime.close();
  const townBytes = dirBytes(root);
  const journalizedBytes = journalBytes(root);
  const historyBytes = ['resident-history.jsonl', 'resident-history-index.bin'].reduce(
    (sum, name) => sum + (existsSync(join(root, name)) ? statSync(join(root, name)).size : 0),
    0,
  );
  // The population that ever lived (immigration can have grown it), and the resident-days the
  // ledgers divide by: measured from the clock, not assumed from --count.
  const everLived = ids.length;
  const populationForRates = Object.keys(runtime.state.world.agents).length || count;
  phase('snapshot-reopen');
  const snapshotStart = performance.now();
  runtime = new OpenSocietyRuntime(root, undefined, storage);
  const reopenMs = performance.now() - snapshotStart;
  // Commits replayed after the newest snapshot: what the reopen time is mostly made of.
  const openedFromSnapshot = runtime.journal.openedFromSnapshot;
  const reopenReplayedCommits = runtime.state.revision - openedFromSnapshot;
  const reopenedRevision = runtime.state.revision;
  runtime.close();
  // Genesis replay: remove the snapshots and open the same journal from sequence 1. This is the
  // measurement the N = 10,000 extrapolation needs (opening time must not grow with town age only
  // because snapshots are missing), and the replay must reach the same revision.
  let genesisReplay;
  if (!values['no-genesis']) {
    rmSync(join(root, 'journal-snapshots'), { recursive: true, force: true });
    phase('genesis-replay');
    const genesisStart = performance.now();
    runtime = new OpenSocietyRuntime(root, undefined, storage);
    const genesisMs = performance.now() - genesisStart;
    genesisReplay = {
      ms: round(genesisMs),
      commits: runtime.state.revision,
      equalsCommitted: runtime.state.revision === reopenedRevision,
      stateDigestEqualsLive: digest(runtime.state) === finalDigests.stateDigest,
      stateJsonSha256: createHash('sha256').update(JSON.stringify(runtime.state)).digest('hex'),
    };
    runtime.close();
  }
  let verifyMs;
  if (values.verify) {
    const verifyStart = performance.now();
    verifyOpenSocietyJournal(root);
    verifyMs = performance.now() - verifyStart;
  }
  const memory = {
    heapUsedPeakMB: round(peak.heapMB),
    rssPeakMB: round(peak.rssMB),
    maxRssMB: round(process.resourceUsage().maxRSS / 1024),
    heapMBAtEnd: heapMB,
    stateMB,
    townMB: round(townBytes / 1e6),
    snapshotMB: round(newestSnapshotBytes(root) / 1e6),
  };
  const brain = buildBrainLedger({
    population: populationForRates,
    simulatedDays: simulated,
    residentDays,
    turns,
    wakeReasons,
    requestsPerWake,
    requestsPerWakeSource,
    socialLoad: {
      ...socialLoad,
      realizedPerResidentDay: Object.fromEntries(
        Object.entries(socialLoad.attempts).map(([kind, attempts]) => [
          kind,
          residentDays === 0 ? 0 : round(attempts / residentDays, 2),
        ]),
      ),
    },
  });
  const events = buildEventLedger({
    commits: commitStats.commits,
    events: commitStats.events,
    population: populationForRates,
    simulatedDays: simulated,
    residentDays,
    journalBytes: journalizedBytes,
    townBytes,
    historyBytes,
    commitSamples: samples.commit,
  });
  const compute = buildComputeLedger({
    population: populationForRates,
    simulatedDays: simulated,
    engineSeconds: wallMs / 1000,
    steps: {
      invoke: samples.invoke,
      advance: samples.advance,
      beginTurn: samples.beginTurn,
      finishTurn: samples.finishTurn,
      context: samples.context,
    },
    founding: { manifestMs: round(manifestMs), openMs: round(openMs) },
    ...(genesisReplay === undefined
      ? {}
      : { genesisReplay: { ...genesisReplay, evidence: 'script' } }),
    snapshotReplay: {
      ms: round(reopenMs),
      replayedCommits: reopenReplayedCommits,
      openedFromSnapshot,
      evidence: 'script',
    },
    memory,
    residentDays,
  });
  const report = {
    schemaVersion: SCALE_BENCH_SCHEMA_VERSION,
    evidence: SCALE_BENCH_EVIDENCE,
    ...(values.label === undefined ? {} : { label: values.label }),
    run: {
      commit: gitCommit(),
      profile: values.profile,
      life: values.life,
      count,
      everLived,
      simulatedDays: round(simulated),
      residentDays: round(residentDays),
      concurrency,
      machine: machine(),
      generatedBy: 'apps/residents/scripts/bench-scale.mjs',
      engine: runtime?.journal?.engine ?? engine ?? 'manifest',
      ...(stoppedEarly ? { stoppedEarly: true, maxWallSeconds: maxWallMs / 1000 } : {}),
      ...(values['start-hour'] === undefined
        ? {}
        : { startHour: Number(values['start-hour']), preRollSeconds: round(preRollMs / 1000) }),
      ...(values.hours === undefined ? {} : { simulatedHours: Number(values.hours) }),
      evidence: SCALE_BENCH_EVIDENCE,
    },
    brain,
    events,
    compute,
    journal: {
      ...finalDigests,
      seededIds: values['seeded-ids'],
      groupCommit,
      fsyncs: journalFsyncs,
      fsyncsPerSimulatedDay: simulated === 0 ? 0 : round(journalFsyncs / simulated, 2),
      commitsPerFsync: journalFsyncs === 0 ? 0 : round(commitStats.commits / journalFsyncs, 2),
      // One fsync per commit is the pre-policy baseline for the same commit stream.
      fsyncReduction: journalFsyncs === 0 ? 0 : round(commitStats.commits / journalFsyncs, 2),
    },
    ...(verifyMs === undefined ? {} : { verifyJournalSeconds: round(verifyMs / 1000) }),
    breakdown: {
      capabilities: Object.fromEntries(
        Object.entries(commitStats.capabilities)
          .sort(([, a], [, b]) => b - a)
          .slice(0, 15),
      ),
      eventTypes: Object.fromEntries(
        Object.entries(commitStats.eventTypes)
          .sort(([, a], [, b]) => b - a)
          .slice(0, 15),
      ),
      ...(values.breakdown
        ? {
            commits: Object.fromEntries(
              Object.entries(breakdown)
                .sort(([, a], [, b]) => b.bytes - a.bytes)
                .slice(0, 10)
                .map(([key, value]) => [
                  key,
                  { count: value.commits, mb: round(value.bytes / 1e6) },
                ]),
            ),
            state: stateBreakdown,
          }
        : {}),
    },
    // Prior `scale-bench-v1` fields, unchanged in meaning, for readers written before v2.
    legacy: {
      count,
      ...(growTo === undefined
        ? {}
        : {
            growTo,
            arrivalsPerDay: Number(values['arrivals-per-day'] ?? growTo),
            districts,
            finalPopulation: Object.keys(runtime?.state?.world?.agents ?? {}).length,
            everLived,
            populationByDay: byDay.map((day) => day.population),
          }),
      profile: values.profile,
      wakeGrid: manifest.policy.wakeGrid ?? null,
      residentMemory: manifest.policy.memory?.version ?? null,
      addressedWake: manifest.policy.addressedWake ?? null,
      vitality: manifest.provenance.vitality ?? null,
      concurrency,
      simulatedDays: round(simulated),
      turns,
      opportunitiesPerResidentDay: round(turns / count / simulated),
      wakeReasons: Object.fromEntries(
        Object.entries(
          brain.categories.resident.wakeReasons.reduce(
            (bag, entry) => ({ ...bag, [entry.reason]: entry.wakes }),
            {},
          ),
        ),
      ),
      commits: commitStats.commits,
      engineSeconds: round(wallMs / 1000),
      townMB: round(townBytes / 1e6),
      historyMB: round(historyBytes / 1e6),
      mbPerResidentDay: round(townBytes / 1e6 / residentDays),
      bytesPerCommit: commitStats.commits === 0 ? 0 : Math.round(townBytes / commitStats.commits),
      msPerInvoke: round(spent.invoke / calls.invoke),
      msPerAdvance: round(spent.advance / calls.advance),
      msPerTurnBookkeeping: round((spent.begin + spent.finish) / turns),
      msPerTurnBookkeepingByDay: byDay.map((day) => round(day.ms / day.turns)),
      msPerInvokeByDay: byDay.map((day) => round(day.invokeMs / day.invokes)),
      stateMBByDay: byDay.map((day) => day.stateMB),
      snapshotMBByDay: byDay.map((day) => day.snapshotMB),
      heapMBByDay: byDay.map((day) => day.heapMB),
      rounds: rounds.count,
      roundsPerDay: round(rounds.count / simulated),
      avgDuePerRound: round(rounds.due / rounds.count),
      maxDuePerRound: rounds.maxDue,
      advanceCommitsPerDay: round(calls.advance / simulated),
      contextKB: round(calls.contextBytes / turns / 1024),
      msPerContext: round(spent.context / turns),
      heapMB,
      stateMB,
      reopenSeconds: round(reopenMs / 1000),
      reopenReplayedCommits,
      refusals,
    },
  };
  const text = JSON.stringify(report, null, 2);
  if (values.out !== undefined) {
    mkdirSync(dirname(values.out), { recursive: true });
    writeFileSync(values.out, `${text}\n`);
  }
  console.log(text);
} finally {
  rmSync(root, { recursive: true, force: true });
}
