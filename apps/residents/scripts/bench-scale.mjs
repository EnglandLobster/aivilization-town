// Scripted load test of the open-society runtime: no model, no network. Residents take turns
// through the same runtime calls a real run makes (beginTurn, context, invoke, finishTurn,
// advanceTime), in rounds chosen by the same scheduler (planResidentRound) as `run`, so it
// measures the engine, the journal and the schedule, not cognition. It is an executable pipeline
// for mechanism work; its numbers say nothing about what a real society does.
//
//   node --expose-gc scripts/bench-scale.mjs --count 50 --days 1 [--profile town-interdependent-v1]
//     [--breakdown] [--concurrency N (default: everyone due at once)]
//     [--wake-grid off|QUANTUM_MS (default: profile)] [--verify (time verify-journal on the town)]
//     [--resident-memory (resident-memory-v1 context; residents also write notes)]
//     [--addressed-wake (resident-addressed-wake-v1 on top of the profile)]
//     [--grow-to N --arrivals-per-day K [--districts D]] (resident-immigration-v1: start with --count,
//     newcomers arrive once a simulated day up to N residents; D districts of room, default enough for N)
//     [--vitality (resident-vitality-v1: bodies can die; residents then also eat, buying Apples when out)]
//
// Per simulated day it reports turn bookkeeping and invoke cost, the size of the in-memory state
// (as snapshot JSON), the newest snapshot file and, with --expose-gc, the heap after a collection,
// and how many opportunities each wake reason produced.
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { performance } from 'node:perf_hooks';
import { RESIDENT_MEMORY_POLICY } from '@aivilization/agent-runtime';
import {
  createTownManifest,
  OpenSocietyRuntime,
  planResidentRound,
  postRoundAdvanceMs,
  residentIds,
  verifyOpenSocietyJournal,
} from '@aivilization/worker';

const { values } = parseArgs({
  options: {
    count: { type: 'string', default: '8' },
    days: { type: 'string', default: '1' },
    profile: { type: 'string', default: 'town-interdependent-v1' },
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
  },
});
const count = Number(values.count);
const simDays = Number(values.days);
const growTo = values['grow-to'] === undefined ? undefined : Number(values['grow-to']);
// Room to grow: town-districts-v1 has 100 homes per district.
const districts =
  values.districts !== undefined
    ? Number(values.districts)
    : growTo === undefined
      ? undefined
      : Math.max(Math.ceil(count / 40), Math.ceil(growTo / 100));
const concurrency = Number(values.concurrency ?? growTo ?? count);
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
const newestSnapshotBytes = (dir) => {
  try {
    const names = readdirSync(join(dir, 'journal-snapshots')).filter((n) => n.endsWith('.json'));
    return names.length ? statSync(join(dir, 'journal-snapshots', names.sort().at(-1))).size : 0;
  } catch {
    return 0;
  }
};
try {
  const created = createTownManifest({
    profile: values.profile,
    count,
    initialization: 'settled',
    ...(districts === undefined ? {} : { districts }),
    ...(values.vitality ? { vitality: true } : {}),
    ...(growTo === undefined
      ? {}
      : {
          immigration: {
            maxArrivalsPerInterval: Number(values['arrivals-per-day'] ?? growTo),
            maxPopulation: growTo,
          },
        }),
  });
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
  const manifest = { ...created, policy };
  let runtime = new OpenSocietyRuntime(root, manifest);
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
  // Turn bookkeeping (beginTurn + finishTurn), invoke cost and state size per simulated day, to see
  // whether any of them grows with the town's age.
  const byDay = [];
  const dayOf = (now) => {
    const index = Math.floor((now - start) / 86_400_000);
    if (byDay[index] === undefined) {
      globalThis.gc?.();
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
      runtime.invoke(actorId, { name, arguments: args, requestId: randomUUID() }),
    );
    const day = dayOf(runtime.state.world.clock.now);
    day.invokeMs += performance.now() - from;
    day.invokes++;
    if (!result.ok)
      refusals[`${name}:${result.error}`] = (refusals[`${name}:${result.error}`] ?? 0) + 1;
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
  let residentDays = 0;
  const advance = (deltaMs) => {
    calls.advance++;
    const from = runtime.state.world.clock.now;
    const people = Object.keys(runtime.state.world.agents).length;
    const advanced = timed('advance', () => runtime.advanceTime(deltaMs, randomUUID()));
    residentDays += (people * (runtime.state.world.clock.now - from)) / 86_400_000;
    if (!advanced.ok) throw new Error(advanced.error);
  };
  let turns = 0;
  const wakeReasons = {};
  const rounds = { count: 0, due: 0, maxDue: 0 };
  const wallStart = performance.now();
  while (runtime.state.world.clock.now < end) {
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
    // Everyone in the round begins on the same world, then acts, then finishes (as in `run`).
    for (const actorId of plan.actorIds) {
      bookkeeping(() => {
        const reason = timed('begin', () => runtime.beginTurn(actorId)).reason.split(':')[0];
        wakeReasons[reason] = (wakeReasons[reason] ?? 0) + 1;
      });
      calls.contextBytes += JSON.stringify(timed('context', () => runtime.context(actorId))).length;
    }
    const hour = Math.floor(((now - start) / 3_600_000) % 24);
    for (const actorId of plan.actorIds) {
      const turn = turns++;
      day.turns++;
      call(actorId, 'world.observe', { view: 'self' });
      call(actorId, 'world.observe', { view: 'location' });
      const recipientId = ids[(ids.indexOf(actorId) + 1 + (turn % 7)) % ids.length];
      if (turn % 5 === 0)
        call(actorId, 'messages.send', {
          recipientId,
          content: 'How is the harvest going today? '.repeat(4),
        });
      // With resident memory, a note about whoever they wrote to, and now and then the self page.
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
      bookkeeping(() =>
        timed('finish', () => runtime.finishTurn(actorId, { summary: 'scripted' })),
      );
    const cadence = postRoundAdvanceMs(runtime.manifest.policy);
    if (cadence !== undefined) advance(cadence);
  }
  const wallMs = performance.now() - wallStart;
  ids = residentIds(runtime.state);
  const commits = runtime.state.revision;
  const simulated = (runtime.state.world.clock.now - start) / 86_400_000;
  globalThis.gc?.();
  const heapMB = Math.round(process.memoryUsage().heapUsed / 1e6);
  const stateMB = round(JSON.stringify(runtime.state).length / 1e6);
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
  runtime.close();
  const bytes = dirBytes(root);
  const historyBytes = ['resident-history.jsonl', 'resident-history-index.bin'].reduce(
    (sum, name) => sum + (existsSync(join(root, name)) ? statSync(join(root, name)).size : 0),
    0,
  );
  const openStart = performance.now();
  runtime = new OpenSocietyRuntime(root);
  const reopenMs = performance.now() - openStart;
  // Commits replayed after the newest snapshot: what the reopen time is mostly made of.
  const reopenReplayedCommits = runtime.state.revision - runtime.journal.openedFromSnapshot;
  runtime.close();
  let verifyMs;
  if (values.verify) {
    const verifyStart = performance.now();
    verifyOpenSocietyJournal(root);
    verifyMs = performance.now() - verifyStart;
  }
  console.log(
    JSON.stringify(
      {
        count,
        ...(growTo === undefined
          ? {}
          : {
              growTo,
              arrivalsPerDay: Number(values['arrivals-per-day'] ?? growTo),
              districts,
              finalPopulation: Object.keys(runtime.state.world.agents).length,
              everLived: ids.length,
              populationByDay: byDay.map((day) => day.population),
            }),
        profile: values.profile,
        wakeGrid: runtime.manifest.policy.wakeGrid ?? null,
        residentMemory: runtime.manifest.policy.memory?.version ?? null,
        addressedWake: runtime.manifest.policy.addressedWake ?? null,
        vitality: runtime.manifest.provenance.vitality ?? null,
        ...(values.vitality
          ? {
              deaths: Object.values(runtime.state.residents)
                .filter((r) => r.deceased)
                .map((r) => ({ residentId: r.actorId, ...r.deceased })),
              lowestHealth: Math.round(
                Math.min(
                  ...Object.values(runtime.state.world.agents).map((a) => a.physiology.health),
                ),
              ),
            }
          : {}),
        concurrency,
        simulatedDays: round(simulated),
        turns,
        opportunitiesPerResidentDay: round(turns / count / simulated),
        wakeReasons,
        commits,
        engineSeconds: round(wallMs / 1000),
        townMB: round(bytes / 1e6),
        // Every experience and reminder/cognition version, on disk (derived from the journal).
        historyMB: round(historyBytes / 1e6),
        mbPerResidentDay: round(bytes / 1e6 / residentDays),
        bytesPerCommit: Math.round(bytes / commits),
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
        snapshotMB: round(newestSnapshotBytes(root) / 1e6),
        reopenSeconds: round(reopenMs / 1000),
        reopenReplayedCommits,
        ...(verifyMs === undefined ? {} : { verifyJournalSeconds: round(verifyMs / 1000) }),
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
              stateBreakdown,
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
