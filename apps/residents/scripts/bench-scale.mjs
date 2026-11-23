// Scripted load test of the open-society runtime: no model, no network. Residents take turns
// through the same runtime calls a real run makes (beginTurn, context, invoke, finishTurn,
// advanceTime), in rounds chosen by the same scheduler (planResidentRound) as `run`, so it
// measures the engine, the journal and the schedule, not cognition. It is an executable pipeline
// for mechanism work; its numbers say nothing about what a real society does.
//
//   node scripts/bench-scale.mjs --count 50 --days 1 [--profile town-interdependent-v1] [--breakdown]
//     [--concurrency N (default: everyone due at once)] [--wake-grid off|QUANTUM_MS (default: profile)]
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { performance } from 'node:perf_hooks';
import {
  createTownManifest,
  OpenSocietyRuntime,
  planResidentRound,
  postRoundAdvanceMs,
} from '@aivilization/worker';

const { values } = parseArgs({
  options: {
    count: { type: 'string', default: '8' },
    days: { type: 'string', default: '1' },
    profile: { type: 'string', default: 'town-interdependent-v1' },
    breakdown: { type: 'boolean', default: false },
    concurrency: { type: 'string' },
    'wake-grid': { type: 'string' },
  },
});
const count = Number(values.count);
const simDays = Number(values.days);
const concurrency = Number(values.concurrency ?? count);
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
const round = (value) => Math.round(value * 10) / 10;
try {
  const created = createTownManifest({
    profile: values.profile,
    count,
    initialization: 'settled',
  });
  // Compare schedules on the same town: without the grid (historical) or with another quantum.
  const grid = values['wake-grid'];
  const policy = { ...created.policy };
  if (grid !== undefined) delete policy.wakeGrid;
  if (grid !== undefined && grid !== 'off')
    policy.wakeGrid = { version: 'resident-wake-grid-v1', quantumMs: Number(grid) };
  const manifest = { ...created, policy };
  let runtime = new OpenSocietyRuntime(root, manifest);
  const ids = manifest.residents.map((resident) => resident.id);
  const locations = Object.keys(manifest.initialWorld.locations);
  // Residents move within their home district (town-districts-v1 suffixes IDs with -dNN) and
  // study only at a course location, going to their district's school first.
  const districtOf = (locationId) => /-d\d+$/.exec(locationId ?? '')?.[0] ?? '';
  const localPlaces = (actorId) =>
    locations.filter(
      (id) =>
        districtOf(id) === districtOf(manifest.initialWorld.agents[actorId].residenceLocationId),
    );
  const isSchool = (id) => manifest.initialWorld.locations[id]?.kind === 'education';
  const start = runtime.state.world.clock.now;
  const end = start + simDays * 86_400_000;
  const spent = { invoke: 0, advance: 0, begin: 0, finish: 0, context: 0 };
  const calls = { invoke: 0, advance: 0, contextBytes: 0 };
  const refusals = {};
  const timed = (key, action) => {
    const from = performance.now();
    const result = action();
    spent[key] += performance.now() - from;
    return result;
  };
  const call = (actorId, name, args) => {
    calls.invoke++;
    const result = timed('invoke', () =>
      runtime.invoke(actorId, { name, arguments: args, requestId: randomUUID() }),
    );
    if (!result.ok)
      refusals[`${name}:${result.error}`] = (refusals[`${name}:${result.error}`] ?? 0) + 1;
  };
  const advance = (deltaMs) => {
    calls.advance++;
    const advanced = timed('advance', () => runtime.advanceTime(deltaMs, randomUUID()));
    if (!advanced.ok) throw new Error(advanced.error);
  };
  let turns = 0;
  const rounds = { count: 0, due: 0, maxDue: 0 };
  // Turn bookkeeping (beginTurn + finishTurn) per simulated day, to see whether it grows with age.
  const bookkeepingByDay = [];
  const wallStart = performance.now();
  while (runtime.state.world.clock.now < end) {
    const plan = planResidentRound(runtime.state, runtime.manifest.policy, concurrency);
    if (plan.kind === 'idle') break;
    if (plan.kind === 'advance') {
      advance(plan.deltaMs);
      continue;
    }
    rounds.count++;
    rounds.due += plan.due;
    rounds.maxDue = Math.max(rounds.maxDue, plan.due);
    const now = runtime.state.world.clock.now;
    const day = (bookkeepingByDay[Math.floor((now - start) / 86_400_000)] ??= { ms: 0, turns: 0 });
    const bookkeeping = (action) => {
      const from = performance.now();
      action();
      day.ms += performance.now() - from;
    };
    // Everyone in the round begins on the same world, then acts, then finishes (as in `run`).
    for (const actorId of plan.actorIds) {
      bookkeeping(() => timed('begin', () => runtime.beginTurn(actorId)));
      calls.contextBytes += JSON.stringify(timed('context', () => runtime.context(actorId))).length;
    }
    const hour = Math.floor(((now - start) / 3_600_000) % 24);
    for (const actorId of plan.actorIds) {
      const turn = turns++;
      day.turns++;
      call(actorId, 'world.observe', { view: 'self' });
      call(actorId, 'world.observe', { view: 'location' });
      if (turn % 5 === 0)
        call(actorId, 'messages.send', {
          recipientId: ids[(ids.indexOf(actorId) + 1 + (turn % 7)) % ids.length],
          content: 'How is the harvest going today? '.repeat(4),
        });
      const here = runtime.state.world.agents[actorId].locationId;
      const local = localPlaces(actorId).filter((id) => id !== here);
      if (hour >= 22 || hour < 6) call(actorId, 'world.sleep', { durationSeconds: 6 * 3600 });
      else if (turn % 2 === 0)
        call(actorId, 'world.move', { targetLocationId: local[turn % local.length] });
      else if (isSchool(here)) call(actorId, 'world.study', { durationSeconds: 3600 });
      else call(actorId, 'world.move', { targetLocationId: local.find(isSchool) });
    }
    for (const actorId of plan.actorIds)
      bookkeeping(() =>
        timed('finish', () => runtime.finishTurn(actorId, { summary: 'scripted' })),
      );
    const cadence = postRoundAdvanceMs(runtime.manifest.policy);
    if (cadence !== undefined) advance(cadence);
  }
  const wallMs = performance.now() - wallStart;
  const commits = runtime.state.revision;
  const simulated = (runtime.state.world.clock.now - start) / 86_400_000;
  const heapMB = Math.round(process.memoryUsage().heapUsed / 1e6);
  const breakdown = {};
  if (values.breakdown)
    for (let sequence = 1; sequence <= commits; sequence += 500)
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
  runtime.close();
  const bytes = dirBytes(root);
  const openStart = performance.now();
  runtime = new OpenSocietyRuntime(root);
  const reopenMs = performance.now() - openStart;
  runtime.close();
  console.log(
    JSON.stringify(
      {
        count,
        profile: values.profile,
        wakeGrid: runtime.manifest.policy.wakeGrid ?? null,
        concurrency,
        simulatedDays: round(simulated),
        turns,
        commits,
        engineSeconds: round(wallMs / 1000),
        townMB: round(bytes / 1e6),
        mbPerResidentDay: round(bytes / 1e6 / count / simulated),
        bytesPerCommit: Math.round(bytes / commits),
        msPerInvoke: round(spent.invoke / calls.invoke),
        msPerAdvance: round(spent.advance / calls.advance),
        msPerTurnBookkeeping: round((spent.begin + spent.finish) / turns),
        msPerTurnBookkeepingByDay: bookkeepingByDay.map((day) => round(day.ms / day.turns)),
        rounds: rounds.count,
        roundsPerDay: round(rounds.count / simulated),
        avgDuePerRound: round(rounds.due / rounds.count),
        maxDuePerRound: rounds.maxDue,
        advanceCommitsPerDay: round(calls.advance / simulated),
        contextKB: round(calls.contextBytes / turns / 1024),
        msPerContext: round(spent.context / turns),
        heapMB,
        reopenSeconds: round(reopenMs / 1000),
        refusals,
        ...(values.breakdown
          ? {
              breakdown: Object.fromEntries(
                Object.entries(breakdown)
                  .sort(([, a], [, b]) => b.bytes - a.bytes)
                  .slice(0, 10)
                  .map(([key, value]) => [
                    key,
                    { count: value.commits, mb: round(value.bytes / 1e6) },
                  ]),
              ),
            }
          : {}),
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
