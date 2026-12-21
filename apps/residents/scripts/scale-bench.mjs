#!/usr/bin/env node
// Deterministic scale and capacity benchmark scaffold (`scale-bench`):
//
//   node scripts/scale-bench.mjs --profile quick|full [--out-dir DIR]
//
// No model, no network: every run uses scripted residents through the real runtime scheduler and
// the real journal, in temporary directories that are deleted before exit. The orchestrator spawns
// one child per measurement so peak RSS belongs to that size alone (maxRSS), then runs a separate
// generation-2 token probe (real `buildOpenResidentContext` + slim `residentAgentGen2Opening/Wake`
// messages) and writes structured JSON + Markdown (`scale-capacity-<profile>.json|md`).
//
// Profiles:
//   quick — single 1×150 for 1 simulated day, multi 3×100 for 25 hourly epochs, 6h token probe.
//   full  — single 1×150 / 1×300 / 1×500 / 1×1000 for 1 simulated day each, multi 3×100 + 10×100
//           for 25 hourly epochs each (one simulated day plus the epoch that delivers the first
//           gazette), and a 24h generation-2 token probe.
//
// Evidence discipline: engine/journal/token/epoch numbers are `script` measurements; the model
// rates, KV size and requests-per-wake divisor are cited assumptions (`measured-elsewhere`); the
// 500 / 1,000 / 10×100 real-model slot, KV and wall-clock budgets are explicitly `extrapolated`.
import { spawnSync } from 'node:child_process';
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
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import {
  createTownManifest,
  civilizationPaths,
  civLedgerGenesisHash,
  digest,
  OpenSocietyRuntime,
  openCivLedger,
  openSocietyTownHandle,
  planResidentRound,
  postRoundAdvanceMs,
  readCivilizationManifest,
  recoverCivCoordinator,
  residentIds,
  runCivEpoch,
  COUNTY_TOWN_2024_G2_DEFINITION,
  townV2LifeFeatures,
  verifyOpenSocietyJournal,
} from '@aivilization/worker';
import {
  buildCapacityBudget,
  estimateRequestTokens,
  estimateTokens,
  KV_CACHE_TOKENS_SINGLE_PRO_6000,
  percentileSummary,
  profileConfig,
  renderDossierV2,
  RESIDENT_AGENT_SYSTEM_PROMPT_G2,
  residentAgentGen2Opening,
  residentAgentGen2Wake,
  residentAgentToolsFor,
  SCALE_CAPACITY_SCHEMA_VERSION,
  summarizeTokenSamples,
} from '../dist/index.js';
import {
  eventCount,
  eventFamilies,
  TOWN_G_REQUESTS_PER_WAKE,
  TOWN_G_REQUESTS_PER_WAKE_SOURCE,
} from './scaleBenchLedger.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const cli = join(here, '..', 'dist', 'cli.js');
const scriptPath = fileURLToPath(import.meta.url);

const { values } = parseArgs({
  options: {
    profile: { type: 'string', default: 'quick' },
    'out-dir': { type: 'string' },
    child: { type: 'string' },
    count: { type: 'string' },
    days: { type: 'string' },
    hours: { type: 'string' },
    towns: { type: 'string' },
    preset: { type: 'string' },
    epochs: { type: 'string' },
    'rss-abort-mb': { type: 'string' },
    'max-wall-seconds': { type: 'string' },
    keep: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});

if (values.help) {
  process.stdout.write(
    [
      'scale-bench — deterministic scale + capacity benchmark (no model, no network)',
      '  node scripts/scale-bench.mjs --profile quick|full [--out-dir DIR]',
      '  children (internal): --child single|multi|tokens ...',
      '',
    ].join('\n'),
  );
  process.exit(0);
}

const round = (value, digits = 2) => {
  if (!Number.isFinite(value)) return 0;
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};
const progress = (message) => process.stderr.write(`scale-bench: ${message}\n`);
const gitCommit = () => {
  try {
    return spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }).stdout.trim();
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
const dirBytes = (dir) => {
  if (!existsSync(dir)) return 0;
  return readdirSync(dir, { withFileTypes: true }).reduce(
    (sum, entry) =>
      sum +
      (entry.isDirectory()
        ? dirBytes(join(dir, entry.name))
        : statSync(join(dir, entry.name)).size),
    0,
  );
};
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
const snapshotStats = (dir) => {
  const snapshotsDir = join(dir, 'journal-snapshots');
  if (!existsSync(snapshotsDir)) return { count: 0, totalBytes: 0, newestBytes: 0 };
  const names = readdirSync(snapshotsDir)
    .filter((name) => name.endsWith('.json'))
    .sort();
  return {
    count: names.length,
    totalBytes: names.reduce((sum, name) => sum + statSync(join(snapshotsDir, name)).size, 0),
    newestBytes: names.length ? statSync(join(snapshotsDir, names.at(-1))).size : 0,
  };
};
const runCli = (args) => {
  const started = performance.now();
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  return {
    ms: performance.now() - started,
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
};
// ---------------------------------------------------------------------------------------------
// Child: single-town ladder (one process per point so maxRSS is isolated).
// ---------------------------------------------------------------------------------------------
async function runSingleChild() {
  const count = Number(values.count);
  const days = Number(values.days);
  if (!(count > 0 && days > 0)) throw new Error('single-child-needs-positive-count-and-days');
  const rssAbortMb = Number(values['rss-abort-mb'] ?? 13312);
  const maxWallMs = Number(values['max-wall-seconds'] ?? 480) * 1000;
  const root = mkdtempSync(join(tmpdir(), `scale-bench-single-${count}-`));
  const keep = values.keep;
  let runtime;
  try {
    const definition = {
      ...COUNTY_TOWN_2024_G2_DEFINITION,
      scale: {
        ...(COUNTY_TOWN_2024_G2_DEFINITION.scale ?? {}),
        capacity: {
          districtMaxResidents: Math.min(count, 200),
          townMaxResidents: count,
        },
      },
    };
    const manifestStart = performance.now();
    const manifest = createTownManifest({
      profile: 'town-v2',
      count,
      initialization: 'settled',
      definition,
      ...townV2LifeFeatures(1),
      publicRegistries: true,
      marketStreet: true,
      journalGroupCommit: true,
      engine: 'scale-engine-v3',
    });
    const manifestMs = performance.now() - manifestStart;
    const openStart = performance.now();
    runtime = new OpenSocietyRuntime(root, manifest);
    const openMs = performance.now() - openStart;

    // Deterministic request ids: the journal is reproducible across identical runs.
    let seededId = 0;
    const requestId = () => `00000000-0000-4000-8000-${String(++seededId).padStart(12, '0')}`;
    let ids = residentIds(runtime.state);
    const locations = Object.keys(manifest.initialWorld.locations);
    const districtOf = (locationId) => /-d\d+$/.exec(locationId ?? '')?.[0] ?? '';
    const localPlaces = (actorId) =>
      locations.filter(
        (id) =>
          districtOf(id) === districtOf(runtime.state.world.agents[actorId].residenceLocationId),
      );
    const isSchool = (id) => manifest.initialWorld.locations[id]?.kind === 'education';
    const start = runtime.state.world.clock.now;
    const end = start + days * 86_400_000;
    const simulatedHoursTotal = Math.ceil(days * 24);
    const perSimulatedHour = Array.from({ length: simulatedHoursTotal }, () => ({
      advanceMs: 0,
      advances: 0,
      turns: 0,
    }));
    const hourIndex = (at) =>
      Math.max(0, Math.min(simulatedHoursTotal - 1, Math.floor((at - start) / 3_600_000)));
    const spent = {
      advance: 0,
      beginTurn: 0,
      context: 0,
      dossier: 0,
      invoke: 0,
      finishTurn: 0,
      commit: 0,
    };
    const samples = {
      advance: [],
      beginTurn: [],
      context: [],
      dossier: [],
      invoke: [],
      finishTurn: [],
      commit: [],
    };
    const commitStats = { commits: 0, events: 0, capabilities: {}, eventTypes: {} };
    const journal = runtime.journal;
    const originalCommit = journal.commit;
    journal.commit = function commit(input) {
      const from = performance.now();
      const result = originalCommit.call(this, input);
      const ms = performance.now() - from;
      spent.commit += ms;
      samples.commit.push(ms);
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

    const peak = { heapMB: 0, rssMB: 0 };
    const sampleMemory = () => {
      const usage = process.memoryUsage();
      peak.heapMB = Math.max(peak.heapMB, usage.heapUsed / 1e6);
      peak.rssMB = Math.max(peak.rssMB, usage.rss / 1e6);
      if (usage.rss / 1e6 > rssAbortMb) {
        process.stderr.write(
          `${JSON.stringify({
            aborted: 'rss-abort',
            rssMB: Math.round(usage.rss / 1e6),
            limitMB: rssAbortMb,
            simulationTime: runtime.state.world.clock.now,
          })}\n`,
        );
        process.exit(3);
      }
    };
    let residentDays = 0;
    const advance = (deltaMs) => {
      const from = runtime.state.world.clock.now;
      const people = Object.keys(runtime.state.world.agents).length;
      const at = performance.now();
      const result = runtime.advanceTime(deltaMs, requestId());
      const ms = performance.now() - at;
      spent.advance += ms;
      samples.advance.push(ms);
      const now = runtime.state.world.clock.now;
      residentDays += (people * (now - from)) / 86_400_000;
      const bucket = perSimulatedHour[hourIndex(from)];
      bucket.advanceMs += ms;
      bucket.advances++;
      if (!result.ok) throw new Error(`advance-failed:${result.error}`);
    };
    const call = (actorId, name, args) => {
      const at = performance.now();
      const result = runtime.invoke(actorId, {
        name,
        arguments: args,
        requestId: requestId(),
      });
      const ms = performance.now() - at;
      spent.invoke += ms;
      samples.invoke.push(ms);
      return result;
    };
    const messagesPerDay = 2;
    const faceToFacePerDay = 2;
    const ordersPerDay = 0.5;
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
    const runSocialLoad = (actorId, turn) => {
      const body = runtime.state.world.agents[actorId];
      if (body === undefined) return;
      const now = runtime.state.world.clock.now;
      const load = loadOf(actorId);
      const recipientId = ids[(ids.indexOf(actorId) + 1 + (turn % 7)) % ids.length];
      if (load.messageAt <= now) {
        load.messageAt += 86_400_000 / messagesPerDay;
        call(actorId, 'messages.send', {
          recipientId,
          content: 'How is the harvest going today? '.repeat(4),
        });
      }
      if (load.faceAt <= now) {
        load.faceAt += 86_400_000 / faceToFacePerDay;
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
        if (here.length > 0)
          call(actorId, 'nearby.speak', {
            recipientIds: [here[turn % here.length]],
            content: 'Do you have a moment to talk about the harvest?',
          });
      }
      if (load.orderAt <= now) {
        load.orderAt += 86_400_000 / ordersPerDay;
        call(actorId, 'world.trade', {
          commodityName: 'Apple',
          quantity: 1,
          side: 'buy',
        });
      }
    };
    let turns = 0;
    let stoppedEarly = false;
    const wallStart = performance.now();
    while (runtime.state.world.clock.now < end) {
      if (performance.now() - wallStart > maxWallMs) {
        stoppedEarly = true;
        break;
      }
      const plan = planResidentRound(runtime.state, runtime.manifest.policy, count);
      if (plan.kind === 'idle') break;
      if (plan.kind === 'advance') {
        advance(plan.deltaMs);
        continue;
      }
      if (ids.length !== Object.keys(runtime.state.residents).length)
        ids = residentIds(runtime.state);
      const now = runtime.state.world.clock.now;
      const bucket = perSimulatedHour[hourIndex(now)];
      for (const actorId of plan.actorIds) {
        const beginAt = performance.now();
        runtime.beginTurn(actorId);
        const beginMs = performance.now() - beginAt;
        spent.beginTurn += beginMs;
        samples.beginTurn.push(beginMs);
        const contextAt = performance.now();
        const context = runtime.context(actorId);
        const contextMs = performance.now() - contextAt;
        spent.context += contextMs;
        samples.context.push(contextMs);
        if (samples.dossier.length < 500 || (turns + 1) % 25 === 0) {
          const dossierAt = performance.now();
          renderDossierV2(context, 2400);
          const dossierMs = performance.now() - dossierAt;
          spent.dossier += dossierMs;
          samples.dossier.push(dossierMs);
        }
        // Keep the context alive until the turn's actions (the real agent uses it too).
        void context;
      }
      const hour = Math.floor(((now - start) / 3_600_000) % 24);
      for (const actorId of plan.actorIds) {
        const turn = turns++;
        bucket.turns++;
        call(actorId, 'world.observe', { view: 'self' });
        call(actorId, 'world.observe', { view: 'location' });
        runSocialLoad(actorId, turn);
        const body = runtime.state.world.agents[actorId];
        const hereLocation = body.locationId;
        const local = localPlaces(actorId).filter((id) => id !== hereLocation);
        if (hour >= 22 || hour < 6) {
          call(actorId, 'world.sleep', { durationSeconds: 6 * 3600 });
        } else if (turn % 2 === 0) {
          if (local.length > 0)
            call(actorId, 'world.move', { targetLocationId: local[turn % local.length] });
        } else if (isSchool(hereLocation)) {
          call(actorId, 'world.study', { durationSeconds: 3600 });
        } else {
          const school = local.find(isSchool);
          if (school !== undefined) call(actorId, 'world.move', { targetLocationId: school });
        }
      }
      for (const actorId of plan.actorIds) {
        const finishAt = performance.now();
        runtime.finishTurn(actorId, { summary: 'scripted' });
        const finishMs = performance.now() - finishAt;
        spent.finishTurn += finishMs;
        samples.finishTurn.push(finishMs);
      }
      sampleMemory();
      const cadence = postRoundAdvanceMs(runtime.manifest.policy);
      if (cadence !== undefined) advance(cadence);
    }
    const wallMs = performance.now() - wallStart;
    const simulatedDays = (runtime.state.world.clock.now - start) / 86_400_000;
    const simulatedHours = simulatedDays * 24;
    const stateMB = round(JSON.stringify(runtime.state).length / 1e6);
    const finalDigest = digest(runtime.state);
    const revision = runtime.state.revision;
    runtime.close();
    runtime = undefined;
    const townBytes = dirBytes(root);
    const journalBytesTotal = journalBytes(root);
    const snapshots = snapshotStats(root);
    const snapshotReopenAt = performance.now();
    runtime = new OpenSocietyRuntime(root);
    const snapshotReopenMs = performance.now() - snapshotReopenAt;
    const openedFromSnapshot = runtime.journal.openedFromSnapshot;
    runtime.close();
    runtime = undefined;
    rmSync(join(root, 'journal-snapshots'), { recursive: true, force: true });
    const genesisAt = performance.now();
    runtime = new OpenSocietyRuntime(root);
    const genesisMs = performance.now() - genesisAt;
    const genesis = {
      ms: round(genesisMs),
      commits: runtime.state.revision,
      equalsCommitted: runtime.state.revision === revision,
      stateDigestEqualsLive: digest(runtime.state) === finalDigest,
    };
    runtime.close();
    runtime = undefined;
    const verifyAt = performance.now();
    const verifyReport = verifyOpenSocietyJournal(root);
    const verifyMs = performance.now() - verifyAt;
    const phaseMs = Object.fromEntries(
      Object.entries(spent).map(([key, value]) => [key, round(value)]),
    );
    // Top-level phases do not overlap. `journal.commit` is measured through a wrapper and runs
    // *inside* advanceTime / invoke / finishTurn / beginTurn, so it is reported separately rather
    // than added to the denominator (which would double count its time).
    const topLevelSpent = {
      advanceTime: spent.advance,
      invoke: spent.invoke,
      finishTurn: spent.finishTurn,
      beginTurn: spent.beginTurn,
      context: spent.context + spent.dossier,
    };
    const topLevelTotal = Object.values(topLevelSpent).reduce((sum, value) => sum + value, 0);
    const otherMs = Math.max(0, wallMs - topLevelTotal);
    const topLevelMs = {
      ...Object.fromEntries(
        Object.entries(topLevelSpent).map(([key, value]) => [key, round(value)]),
      ),
      other: round(otherMs),
    };
    const phaseShare = Object.fromEntries(
      Object.entries({ ...topLevelSpent, other: otherMs }).map(([key, value]) => [
        key,
        wallMs === 0 ? 0 : round(value / wallMs, 4),
      ]),
    );
    return {
      kind: 'single',
      count,
      days,
      simulatedDays: round(simulatedDays, 3),
      simulatedHours: round(simulatedHours, 2),
      stoppedEarly,
      founding: { manifestMs: round(manifestMs), openMs: round(openMs) },
      engineSeconds: round(wallMs / 1000),
      turns,
      residentDays: round(residentDays),
      wakesPerResidentDay: residentDays === 0 ? 0 : round(turns / residentDays, 2),
      advance: {
        totalMs: round(spent.advance),
        meanPerSimulatedHourMs: simulatedHours === 0 ? 0 : round(spent.advance / simulatedHours),
        samples: percentileSummary(samples.advance),
        perSimulatedHour: perSimulatedHour.map((bucket) => ({
          advanceMs: round(bucket.advanceMs),
          advances: bucket.advances,
          turns: bucket.turns,
        })),
      },
      context: {
        totalMs: round(spent.context),
        perTurn: percentileSummary(samples.context),
        dossierMs: percentileSummary(samples.dossier),
        dossierSamples: samples.dossier.length,
      },
      phases: {
        spentMs: phaseMs,
        topLevelMs,
        shareOfEngineWall: phaseShare,
        nestedJournalCommit: {
          ms: round(spent.commit),
          shareOfEngineWall: wallMs === 0 ? 0 : round(spent.commit / wallMs, 4),
          note: 'journal.commit runs inside advanceTime/invoke/finishTurn/beginTurn; do not add to top-level shares',
        },
        samplesMs: {
          beginTurn: percentileSummary(samples.beginTurn),
          finishTurn: percentileSummary(samples.finishTurn),
          invoke: percentileSummary(samples.invoke),
          commit: percentileSummary(samples.commit),
        },
      },
      events: {
        totalEvents: commitStats.events,
        commits: commitStats.commits,
        eventsPerCommit:
          commitStats.commits === 0 ? 0 : round(commitStats.events / commitStats.commits),
        capabilities: Object.fromEntries(
          Object.entries(commitStats.capabilities)
            .sort(([, a], [, b]) => b - a)
            .slice(0, 12),
        ),
        eventTypes: Object.fromEntries(
          Object.entries(commitStats.eventTypes)
            .sort(([, a], [, b]) => b - a)
            .slice(0, 12),
        ),
      },
      storage: {
        townBytes,
        journalBytes: journalBytesTotal,
        snapshots: {
          ...snapshots,
          newestMB: round(snapshots.newestBytes / 1e6, 3),
          totalMB: round(snapshots.totalBytes / 1e6, 3),
        },
        stateMB,
      },
      memory: {
        maxRssMB: round(process.resourceUsage().maxRSS / 1024),
        peakRssMB: round(peak.rssMB),
        heapUsedPeakMB: round(peak.heapMB),
      },
      snapshotReopen: {
        ms: round(snapshotReopenMs),
        openedFromSnapshot,
        replayedCommits: revision - openedFromSnapshot,
      },
      genesisReplay: genesis,
      verifyJournal: { ms: round(verifyMs), report: verifyReport },
      digest: finalDigest,
    };
  } finally {
    try {
      runtime?.close();
    } catch {
      // Best effort: closing an already-failed runtime or deleting temp state must not mask the result.
    }
    if (!keep) rmSync(root, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------------
// Child: generation-2 slim token probe (real county-g2 member context + slim opening/wake).
// ---------------------------------------------------------------------------------------------
async function runTokensChild() {
  const hours = Number(values.hours ?? 24);
  const rssAbortMb = Number(values['rss-abort-mb'] ?? 13312);
  const maxWallMs = Number(values['max-wall-seconds'] ?? 240) * 1000;
  const root = mkdtempSync(join(tmpdir(), 'scale-bench-tokens-'));
  const keep = values.keep;
  let runtime;
  try {
    const initAt = performance.now();
    const init = runCli([
      'civ',
      'init',
      '--root',
      root,
      '--preset',
      'civilization-2024-g2-v2',
      '--seed',
      'civ-g2-default',
    ]);
    const initMs = performance.now() - initAt;
    if (init.status !== 0) throw new Error(`token-probe-civ-init:${init.stderr}`);
    const founded = JSON.parse(init.stdout);
    const townId = 'lingkou';
    const townRoot = join(root, founded.civilization.towns?.[townId] ?? `towns/${townId}`);
    const openAt = performance.now();
    runtime = new OpenSocietyRuntime(townRoot);
    const openMs = performance.now() - openAt;
    const system = RESIDENT_AGENT_SYSTEM_PROMPT_G2;
    const tools = residentAgentToolsFor('ai-native');
    const staticPrefixTokens = estimateRequestTokens([{ role: 'system', content: system }], tools);
    const systemPromptTokens = estimateTokens(system);
    const toolSchemaTokens = estimateTokens(JSON.stringify(tools));
    const messageTokensOf = (content) =>
      estimateRequestTokens(
        [
          { role: 'system', content: system },
          { role: 'user', content },
        ],
        tools,
      ) - staticPrefixTokens;
    // Empty resident-memory-v2 working memory is what a brand-new conversation opens with; the
    // slim prompt adds its short memory note, so the measured opening includes that fixed part.
    const emptyMemory = {
      checkpoint: undefined,
      episodes: [],
      pending: [],
      nextSeq: 1,
      jots: [],
      nextJotSeq: 1,
      consolidation: undefined,
      consolidationAt: undefined,
    };
    const memoryMeta = { memory: emptyMemory, policy: 'resident-memory-v2', seq: 1, through: 0 };
    const ids = residentIds(runtime.state).sort();
    let seededId = 0;
    const requestId = () => `00000000-0000-4000-8000-${String(++seededId).padStart(12, '0')}`;
    const tokenInput = {
      openingMessageTokens: [],
      wakeMessageTokens: [],
      dossierTokens: [],
      contextMs: [],
      dossierMs: [],
    };
    for (const actorId of ids) {
      const at = performance.now();
      const context = runtime.context(actorId);
      tokenInput.contextMs.push(performance.now() - at);
      const dossierAt = performance.now();
      const dossier = renderDossierV2(context, 2400);
      tokenInput.dossierMs.push(performance.now() - dossierAt);
      tokenInput.dossierTokens.push(estimateTokens(dossier.text));
      const opening = residentAgentGen2Opening({ context, memory: memoryMeta });
      tokenInput.openingMessageTokens.push(messageTokensOf(opening));
    }
    const start = runtime.state.world.clock.now;
    const end = start + hours * 3_600_000;
    let residentDays = 0;
    let turns = 0;
    let wakesSamples = 0;
    let stoppedEarly = false;
    const wallStart = performance.now();
    const advance = (deltaMs) => {
      const from = runtime.state.world.clock.now;
      const people = Object.keys(runtime.state.world.agents).length;
      const result = runtime.advanceTime(deltaMs, requestId());
      if (!result.ok) throw new Error(`token-probe-advance:${result.error}`);
      residentDays += (people * (runtime.state.world.clock.now - from)) / 86_400_000;
    };
    while (runtime.state.world.clock.now < end) {
      if (performance.now() - wallStart > maxWallMs) {
        stoppedEarly = true;
        break;
      }
      if (process.memoryUsage().rss / 1e6 > rssAbortMb) throw new Error('token-probe-rss-abort');
      const plan = planResidentRound(runtime.state, runtime.manifest.policy, ids.length);
      if (plan.kind === 'idle') break;
      if (plan.kind === 'advance') {
        advance(plan.deltaMs);
        continue;
      }
      for (const actorId of plan.actorIds) {
        runtime.beginTurn(actorId);
        const contextAt = performance.now();
        const context = runtime.context(actorId);
        tokenInput.contextMs.push(performance.now() - contextAt);
        if (wakesSamples < 400 || wakesSamples % 10 === 0) {
          const dossierAt = performance.now();
          const dossier = renderDossierV2(context, 2400);
          tokenInput.dossierMs.push(performance.now() - dossierAt);
          tokenInput.dossierTokens.push(estimateTokens(dossier.text));
        }
        const wake = residentAgentGen2Wake({ context, memory: memoryMeta });
        tokenInput.wakeMessageTokens.push(messageTokensOf(wake));
        wakesSamples++;
        runtime.invoke(actorId, {
          name: 'world.observe',
          arguments: { view: 'self' },
          requestId: requestId(),
        });
        runtime.finishTurn(actorId, { summary: 'token-probe' });
        turns++;
      }
      const cadence = postRoundAdvanceMs(runtime.manifest.policy);
      if (cadence !== undefined) advance(cadence);
    }
    const simulatedHours = (runtime.state.world.clock.now - start) / 3_600_000;
    runtime.close();
    runtime = undefined;
    const tokenStats = summarizeTokenSamples(tokenInput);
    return {
      kind: 'tokens',
      evidence: 'script',
      preset: 'civilization-2024-g2-v2',
      townId,
      residents: ids.length,
      initMs: round(initMs),
      openMs: round(openMs),
      probeHours: hours,
      simulatedHours: round(simulatedHours, 2),
      simulatedDays: round(simulatedHours / 24, 3),
      stoppedEarly,
      staticPrefix: {
        staticPrefixTokens: round(staticPrefixTokens),
        systemPromptTokens: round(systemPromptTokens),
        toolSchemaTokens: round(toolSchemaTokens),
      },
      tokenStats,
      turns,
      residentDays: round(residentDays),
      wakesPerResidentDay: residentDays === 0 ? 0 : round(turns / residentDays, 2),
      promptPolicy: {
        task: 'residentAgentGen2Opening / residentAgentGen2Wake (continuing-v1 slim, 6c7d113b)',
        memory: 'empty resident-memory-v2 working memory',
        systemPrompt: 'RESIDENT_AGENT_SYSTEM_PROMPT_G2',
        tools: 'residentAgentToolsFor(gen2, resident-memory-v2)',
      },
    };
  } finally {
    try {
      runtime?.close();
    } catch {
      // Best effort: closing an already-failed runtime or deleting temp state must not mask the result.
    }
    if (!keep) rmSync(root, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------------
// Child: multi-town epoch driver + cross-town ledger + `civ verify`.
// ---------------------------------------------------------------------------------------------
async function runMultiChild() {
  const preset = values.preset;
  const epochs = Number(values.epochs);
  const expectedTowns = values.towns === undefined ? undefined : Number(values.towns);
  if (preset === undefined || !(epochs > 0)) throw new Error('multi-child-needs-preset-and-epochs');
  const rssAbortMb = Number(values['rss-abort-mb'] ?? 13312);
  const root = mkdtempSync(join(tmpdir(), 'scale-bench-multi-'));
  const keep = values.keep;
  const opened = [];
  try {
    const initAt = performance.now();
    const init = runCli([
      'civ',
      'init',
      '--root',
      root,
      '--preset',
      preset,
      '--seed',
      'civ-g2-default',
    ]);
    const initMs = performance.now() - initAt;
    if (init.status !== 0) throw new Error(`multi-civ-init:${init.stderr}`);
    const founded = JSON.parse(init.stdout);
    const civ = readCivilizationManifest(root);
    const townIds = Object.keys(civ.towns).sort();
    if (expectedTowns !== undefined && townIds.length !== expectedTowns)
      throw new Error(`multi-town-count:${townIds.length}!==${expectedTowns}`);
    const paths = civilizationPaths(root);
    const ledger = openCivLedger({
      genesisHash: civLedgerGenesisHash(civ.definitionDigest),
      path: paths.ledger,
    });
    const openAt = performance.now();
    const handles = [];
    for (const townId of townIds) {
      const townRoot = join(root, civ.towns[townId] ?? `towns/${townId}`);
      const runtime = new OpenSocietyRuntime(townRoot);
      opened.push(runtime);
      handles.push(openSocietyTownHandle({ townId, runtime }));
    }
    const openMs = performance.now() - openAt;
    const clock = { startsAt: civ.foundedAt, epochMs: civ.epochMs };
    let state = recoverCivCoordinator(ledger.records(), townIds);
    const epochSamples = [];
    let delivered = 0;
    let sent = 0;
    const peak = { heapMB: 0, rssMB: 0 };
    const sampleMemory = () => {
      const usage = process.memoryUsage();
      peak.heapMB = Math.max(peak.heapMB, usage.heapUsed / 1e6);
      peak.rssMB = Math.max(peak.rssMB, usage.rss / 1e6);
      if (usage.rss / 1e6 > rssAbortMb) throw new Error('multi-rss-abort');
    };
    const driverAt = performance.now();
    for (let index = 0; index < epochs; index++) {
      const at = performance.now();
      const step = await runCivEpoch({ clock, towns: handles, ledger, state });
      epochSamples.push(performance.now() - at);
      delivered += step.result.delivered;
      sent += step.result.sent;
      state = step.state;
      sampleMemory();
    }
    const driverMs = performance.now() - driverAt;
    const simulatedHours = epochs * (civ.epochMs / 3_600_000);
    const envelopeKinds = {};
    for (const record of ledger.records()) {
      if (record.kind !== 'envelope') continue;
      envelopeKinds[record.envelope.kind] = (envelopeKinds[record.envelope.kind] ?? 0) + 1;
    }
    const ledgerRecords = ledger.records().length;
    for (const runtime of opened) runtime.close();
    opened.length = 0;
    const verifyAt = performance.now();
    const verifiedRun = runCli(['civ', 'verify', '--root', root]);
    const verifyMs = performance.now() - verifyAt;
    if (verifiedRun.status !== 0) throw new Error(`multi-civ-verify:${verifiedRun.stderr}`);
    const verified = JSON.parse(verifiedRun.stdout);
    const townJournalBytes = townIds.reduce(
      (sum, townId) => sum + journalBytes(join(root, civ.towns[townId] ?? `towns/${townId}`)),
      0,
    );
    const townBytes = townIds.reduce(
      (sum, townId) => sum + dirBytes(join(root, civ.towns[townId] ?? `towns/${townId}`)),
      0,
    );
    const ledgerBytes = existsSync(paths.ledger) ? statSync(paths.ledger).size : 0;
    return {
      kind: 'multi',
      evidence: 'script',
      preset,
      towns: townIds.length,
      townIds,
      foundedTownCounts: Object.fromEntries(
        townIds.map((townId) => [townId, founded.towns?.[townId]?.residents]),
      ),
      epochs,
      simulatedHours: round(simulatedHours, 2),
      initMs: round(initMs),
      openMs: round(openMs),
      epochDriverMs: round(driverMs),
      epochDriverSeconds: round(driverMs / 1000),
      perEpochMs: percentileSummary(epochSamples),
      delivered,
      sent,
      envelopesOnLedger: envelopeKinds,
      ledgerRecords,
      storage: {
        ledgerBytes,
        townJournalBytes,
        townBytes,
        totalCivBytes: dirBytes(root),
      },
      verify: {
        ms: round(verifyMs),
        ok: verified.ok,
        records: verified.records,
        townsChecked: verified.townsChecked?.length,
        failures: verified.failures,
      },
      memory: {
        maxRssMB: round(process.resourceUsage().maxRSS / 1024),
        peakRssMB: round(peak.rssMB),
        heapUsedPeakMB: round(peak.heapMB),
      },
    };
  } finally {
    for (const runtime of opened) {
      try {
        runtime.close();
      } catch {
        // Best effort: closing an already-failed runtime or deleting temp state must not mask the result.
      }
    }
    if (!keep) rmSync(root, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------------
// Orchestrator: spawn children sequentially, build capacity budget, write JSON + Markdown.
// ---------------------------------------------------------------------------------------------
const runChild = (child, args, label) => {
  progress(`start ${label}`);
  const started = performance.now();
  const result = spawnSync(process.execPath, [scriptPath, '--child', child, ...args], {
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const elapsed = (performance.now() - started) / 1000;
  if (result.status !== 0) {
    throw new Error(
      `${label} exited ${result.status}${result.error ? `: ${result.error.message}` : ''}`,
    );
  }
  const parsed = JSON.parse(result.stdout);
  parsed.childWallSeconds = round(elapsed);
  progress(`done ${label} (${round(elapsed, 1)}s wall)`);
  return parsed;
};

function topHotspots(single) {
  const rows = [];
  for (const point of single) {
    if (point.failed) continue;
    const phases = point.phases.topLevelMs;
    const shares = point.phases.shareOfEngineWall;
    const ranked = Object.entries(phases)
      .filter(([phase]) => phase !== 'other')
      .sort(([, a], [, b]) => b - a)
      .map(([phase, ms]) => ({ phase, ms: round(ms), share: shares[phase] ?? 0 }));
    rows.push({
      count: point.count,
      phases: ranked,
      other: { ms: phases.other, share: shares.other ?? 0 },
      nestedJournalCommit: point.phases.nestedJournalCommit,
      genesisReplayMs: point.genesisReplay.ms,
    });
  }
  return rows;
}

function formatPercent(value) {
  return `${round(value * 100, 1)}%`;
}

function renderMarkdown(report) {
  const lines = [];
  lines.push(`# Scale capacity benchmark (${report.profile})`);
  lines.push('');
  lines.push(
    `Evidence: runs = ${report.evidence.runs}; token probe = ${report.evidence.tokens}; ` +
      `capacity budget = ${report.evidence.capacityBudget}. No model or network calls.`,
  );
  lines.push('');
  lines.push(`- Commit: \`${report.run.commit ?? 'unknown'}\``);
  lines.push(
    `- Machine: ${report.run.machine.cpu}, ${report.run.machine.cores} cores, ` +
      `${report.run.machine.memoryGB} GB RAM, ${report.run.machine.node} (${report.run.machine.platform}/${report.run.machine.os})`,
  );
  lines.push(`- Generated by: \`${report.run.generatedBy}\``);
  lines.push('');
  lines.push('## Single-town ladder');
  lines.push('');
  lines.push(
    '| N | sim days | founding manifest/open (ms) | engine (s) | advance total (ms) | advance/sim h (ms) | context mean/p95 (ms) | dossier mean/p95 (ms) | turns | wakes/res-day | total events | commits | journal (MB) | newest/all snapshots (MB) | genesis replay (s) | verify-journal (s) | maxRSS (MB) | stopped early |',
  );
  lines.push(
    '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |',
  );
  for (const point of report.single) {
    if (point.failed) {
      lines.push(
        `| ${point.count} | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | failed: ${String(point.error).replace(/\|/g, '/')} |`,
      );
      continue;
    }
    lines.push(
      `| ${point.count} | ${point.simulatedDays} | ${point.founding.manifestMs}/${point.founding.openMs} | ${point.engineSeconds} | ${point.advance.totalMs} | ${point.advance.meanPerSimulatedHourMs} | ${point.context.perTurn.mean}/${point.context.perTurn.p95} | ${point.context.dossierMs.mean}/${point.context.dossierMs.p95} | ${point.turns} | ${point.wakesPerResidentDay} | ${point.events.totalEvents} | ${point.events.commits} | ${round(point.storage.journalBytes / 1e6, 2)} | ${point.storage.snapshots.newestMB}/${point.storage.snapshots.totalMB} | ${round(point.genesisReplay.ms / 1000, 2)} | ${round(point.verifyJournal.ms / 1000, 2)} | ${point.memory.maxRssMB} | ${point.stoppedEarly ? 'yes' : 'no'} |`,
    );
  }
  lines.push('');
  lines.push('Per-simulated-hour advance time (ms; JSON holds the full per-hour buckets):');
  lines.push('');
  for (const point of report.single) {
    if (point.failed) continue;
    const buckets = point.advance.perSimulatedHour;
    lines.push(
      `- 1×${point.count}: \`[${buckets.map((bucket) => bucket.advanceMs).join(', ')}]\` (turns per hour: \`[${buckets.map((bucket) => bucket.turns).join(', ')}]\`)`,
    );
  }
  lines.push('');
  lines.push(
    '### Measured phase shares (top-level, non-overlapping, of single-town engine wall time)',
  );
  lines.push('');
  for (const entry of report.hotspots) {
    lines.push(
      `- 1×${entry.count}: ${entry.phases.map((phase) => `${phase.phase} ${phase.ms} ms (${formatPercent(phase.share)})`).join(' · ')} · other ${entry.other.ms} ms (${formatPercent(entry.other.share)}); ` +
        `nested journal.commit ${entry.nestedJournalCommit.ms} ms (${formatPercent(entry.nestedJournalCommit.shareOfEngineWall)} of engine wall, already inside the top-level phases); ` +
        `genesis replay ${round(entry.genesisReplayMs / 1000, 2)} s`,
    );
  }
  lines.push('');
  lines.push('## Multi-town ladder');
  lines.push('');
  lines.push(
    '| towns×size | preset | epochs (sim h) | civ init (s) | open all towns (ms) | epoch driver (s) | per-epoch mean/p95 (ms) | delivered | sent | envelopes on ledger | `civ verify` (s/ok) | maxRSS (MB) | ledger (MB) | town journals (MB) | total dir (MB) |',
  );
  lines.push(
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  );
  for (const point of report.multi) {
    if (point.failed) {
      lines.push(
        `| ${point.label} | — | — | — | — | — | — | — | — | — | — | — | — | — | failed: ${String(point.error).replace(/\|/g, '/')} |`,
      );
      continue;
    }
    lines.push(
      `| ${point.towns}×100 | ${point.preset} | ${point.epochs} (${point.simulatedHours}) | ${round(point.initMs / 1000, 2)} | ${point.openMs} | ${point.epochDriverSeconds} | ${point.perEpochMs.mean}/${point.perEpochMs.p95} | ${point.delivered} | ${point.sent} | ${JSON.stringify(point.envelopesOnLedger)} | ${round(point.verify.ms / 1000, 2)}/${point.verify.ok} | ${point.memory.maxRssMB} | ${round(point.storage.ledgerBytes / 1e6, 2)} | ${round(point.storage.townJournalBytes / 1e6, 2)} | ${round(point.storage.totalCivBytes / 1e6, 2)} |`,
    );
  }
  lines.push('');
  const tokens = report.tokenProbe;
  lines.push('## Generation-2 slim token basis (measured on real contexts)');
  lines.push('');
  lines.push(
    `Probe: \`${tokens.preset}\` member \`${tokens.townId}\` (${tokens.residents} residents, ${tokens.probeHours} simulated h, ${tokens.stoppedEarly ? 'stopped early' : 'full window'}).`,
  );
  lines.push('');
  lines.push('| quantity | mean | p50 | p95 | max | count |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const [label, summary] of [
    ['opening user message tokens (slim gen2)', tokens.tokenStats.openingMessageTokens],
    ['wake user message tokens (slim gen2)', tokens.tokenStats.wakeMessageTokens],
    ['dossier tokens (renderDossierV2, 2,400 budget)', tokens.tokenStats.dossierTokens],
    ['context build ms', tokens.tokenStats.contextMs],
    ['renderDossierV2 ms', tokens.tokenStats.dossierMs],
  ]) {
    lines.push(
      `| ${label} | ${summary.mean} | ${summary.p50} | ${summary.p95} | ${summary.max} | ${summary.count} |`,
    );
  }
  lines.push('');
  lines.push(
    `- Static prefix (gen2 system prompt + tools schema): \`${tokens.staticPrefix.staticPrefixTokens}\` tokens (prompt \`${tokens.staticPrefix.systemPromptTokens}\`, tools \`${tokens.staticPrefix.toolSchemaTokens}\`).`,
  );
  lines.push(
    `- Mean slim message tokens: \`${tokens.tokenStats.meanMessageTokens}\` (opening \`${tokens.tokenStats.meanOpeningMessageTokens}\`, wake \`${tokens.tokenStats.meanWakeMessageTokens}\`).`,
  );
  lines.push(
    `- Scripted gen2 schedule: ${tokens.turns} turns over ${tokens.residentDays} resident-days = \`${tokens.wakesPerResidentDay}\` wakes/resident-day.`,
  );
  lines.push('');
  const budget = report.capacityBudget;
  lines.push('## Real-model capacity budget (extrapolated; not a measured real-model run)');
  lines.push('');
  lines.push(
    `Assumptions: model \`${budget.assumptions.model.name}\` (${budget.assumptions.model.evidence}); prompt tokens/request \`${budget.assumptions.promptTokensPerRequest}\` = static \`${budget.assumptions.staticPrefixTokens}\` + mean message \`${budget.assumptions.meanMessageTokens}\`; requests/wake \`${budget.assumptions.requestsPerWake}\` (${TOWN_G_REQUESTS_PER_WAKE_SOURCE}); wakes/resident-day \`${budget.assumptions.wakesPerResidentDay}\`; KV cache \`${budget.assumptions.kvCacheTokens}\` tokens on ${budget.assumptions.kvCacheDevice}.`,
  );
  lines.push('');
  lines.push(
    '| target | residents | wakes/sim day | requests/sim day | prompt tokens | cold tokens/req | KV tokens/slot | KV concurrent slots | single-stream req s | server throughput req/s | gateway slots | wall h/sim day @gateway | min wall h/sim day | wall days/sim year @gateway | client slots for 1 sim day/24h | min GPUs for 1 sim day/24h |',
  );
  lines.push(
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  );
  for (const target of budget.targets) {
    lines.push(
      `| ${target.id} | ${target.residents} | ${target.wakesPerSimDay} | ${target.requestsPerSimDay} | ${target.kvTokensPerSlot - budget.assumptions.model.outputTokensPerRequest} | ${target.coldTokensPerRequest} | ${target.kvTokensPerSlot} | ${target.kvConcurrentSlots} | ${target.singleStreamRequestSeconds} | ${target.serverThroughputRequestsPerSec} | ${Math.min(budget.assumptions.model.serverSlots, target.kvConcurrentSlots)} | ${target.wallHoursPerSimDayAtGatewaySlots} | ${target.minWallHoursPerSimDayAtServerThroughput} | ${target.wallDaysPerSimYearAtGatewaySlots} | ${target.clientSlotsForOneSimDayIn24WallHours} | ${target.minGpusForOneSimDayIn24WallHours} |`,
    );
  }
  lines.push('');
  lines.push(
    'Limits: these are scripted engine/journal measurements and a token estimate on slim gen2 prompts. They do not prove real-model quality, provider cache behavior, or cross-town social dynamics; the model rates are cited from `town-throughput.mjs`, not re-measured here.',
  );
  lines.push('');
  return lines.join('\n');
}

async function main() {
  if (values.child === 'single') {
    process.stdout.write(`${JSON.stringify(await runSingleChild())}\n`);
    return;
  }
  if (values.child === 'tokens') {
    process.stdout.write(`${JSON.stringify(await runTokensChild())}\n`);
    return;
  }
  if (values.child === 'multi') {
    process.stdout.write(`${JSON.stringify(await runMultiChild())}\n`);
    return;
  }
  const profile = values.profile;
  if (profile !== 'quick' && profile !== 'full') throw new Error(`unknown-profile:${profile}`);
  const config = profileConfig(profile);
  const rssAbortMb = values['rss-abort-mb'] ?? '13312';
  const maxWallSeconds = values['max-wall-seconds'] ?? '480';
  const single = [];
  for (const point of config.single) {
    try {
      single.push(
        await runChild(
          'single',
          [
            '--count',
            String(point.count),
            '--days',
            String(point.days),
            '--rss-abort-mb',
            rssAbortMb,
            '--max-wall-seconds',
            maxWallSeconds,
          ],
          `single 1×${point.count} (${point.days} sim day)`,
        ),
      );
    } catch (error) {
      single.push({
        kind: 'single',
        count: point.count,
        failed: true,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const multi = [];
  for (const point of config.multi) {
    const label = `${point.towns}×${point.perTown}`;
    try {
      multi.push(
        await runChild(
          'multi',
          [
            '--towns',
            String(point.towns),
            '--preset',
            point.preset,
            '--epochs',
            String(point.epochs),
            '--rss-abort-mb',
            rssAbortMb,
          ],
          `multi ${label} (${point.epochs} epochs)`,
        ),
      );
    } catch (error) {
      multi.push({
        kind: 'multi',
        label,
        towns: point.towns,
        failed: true,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const tokenProbe = await runChild(
    'tokens',
    ['--hours', profile === 'quick' ? '6' : '24', '--rss-abort-mb', rssAbortMb],
    `gen2 token probe (${profile === 'quick' ? '6' : '24'}h)`,
  );
  const wakesPerResidentDay =
    tokenProbe.wakesPerResidentDay > 0
      ? tokenProbe.wakesPerResidentDay
      : (single.find((point) => point.count === 150 && !point.failed)?.wakesPerResidentDay ?? 0);
  const capacityBudget = buildCapacityBudget({
    tokenStats: tokenProbe.tokenStats,
    staticPrefixTokens: tokenProbe.staticPrefix.staticPrefixTokens,
    wakesPerResidentDay,
    requestsPerWake: TOWN_G_REQUESTS_PER_WAKE,
    kvCacheTokens: KV_CACHE_TOKENS_SINGLE_PRO_6000,
  });
  const report = {
    schemaVersion: SCALE_CAPACITY_SCHEMA_VERSION,
    profile,
    evidence: {
      runs: 'script',
      tokens: 'script',
      capacityBudget: 'extrapolated-from-script-tokens-and-cited-model-rates',
      requestsPerWake: {
        value: round(TOWN_G_REQUESTS_PER_WAKE, 3),
        evidence: 'measured-elsewhere',
        source: TOWN_G_REQUESTS_PER_WAKE_SOURCE,
      },
    },
    run: {
      commit: gitCommit(),
      generatedBy: 'apps/residents/scripts/scale-bench.mjs',
      machine: machine(),
    },
    config,
    single,
    multi,
    tokenProbe,
    hotspots: topHotspots(single),
    capacityBudget,
    limitations: [
      'Runs use scripted residents through the real runtime/journal with no model or network; they measure engine and storage capacity, not society dynamics or model quality.',
      'Token counts are estimates from estimateTokens/estimateRequestTokens on slim gen2 opening/wake prompts built from real contexts; C0/C1 prefix caching behavior is not measured here.',
      'Capacity extrapolations cite model rates and KV size from town-throughput.mjs (measured elsewhere) and are explicitly extrapolated.',
      'Single-town ladder uses town-v2 --life (v0 definition with capacity override), not the county-g2 roster; token probe uses a real civilization-2024-g2-v2 member.',
    ],
    outputs: {},
  };
  const outDir = resolve(values['out-dir'] ?? join(repoRoot, '.local', 'scale-bench'));
  mkdirSync(outDir, { recursive: true });
  const base = `scale-capacity-${profile}`;
  const jsonPath = join(outDir, `${base}.json`);
  const mdPath = join(outDir, `${base}.md`);
  report.outputs = { json: jsonPath, markdown: mdPath };
  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(mdPath, renderMarkdown(report));
  progress(`wrote ${jsonPath}`);
  progress(`wrote ${mdPath}`);
  process.stdout.write(
    `${JSON.stringify({ ok: true, profile, json: jsonPath, markdown: mdPath })}\n`,
  );
}

await main();
