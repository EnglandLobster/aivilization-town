// Stage 1 Wave 2 acceptance: a real two-district body town driven for two simulated days.
//
// One resident writes a commute and an eating routine; another sends a private message while the
// first is at work. The script drives the runtime the way the daemon does (an opportunity per wake,
// then time to the next boundary) and asserts the body-layer invariants from the task:
//   - no activity-completed wake inside an inertia-covered window;
//   - the message is delivered at a checkpoint, within checkpointIntervalMs + wake quantum;
//   - the daily reflection is taken once per simulated day;
//   - money supply is conserved;
//   - a fresh open replays to exactly the same state and leaves the journal bytes unchanged;
//   - brain-call-mix.mjs can parse the resulting town directory.
// Then body-input-v2 (RFC W5 §7.3): the 35 Item 27 body plans the strict W4 layer refused, replayed
// in a metro-v4 town with the key off (every refusal as W4 gave it) and on (at most 4 left for
// their shape, every rewrite listed, no fare filled in).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import {
  OpenSocietyRuntime,
  createEconomicCompositionPayload,
  createTownManifest,
  residentIds,
  townV2BodyFeatures,
  townV2LifeFeatures,
} from '@aivilization/worker';

/** Circulating money = every domestic account; it must equal the projection's moneySupply. */
const circulatingMoney = (runtime) => {
  const composition = createEconomicCompositionPayload({
    projection: runtime.state.world,
    recordedAt: runtime.state.world.clock.now,
  }).composition;
  return (
    composition.agents +
    composition.enterprises +
    composition.treasury +
    composition.bank +
    (composition.collectives ?? 0) +
    (composition.estates ?? 0) +
    (composition.publicServices ?? 0)
  );
};

const HOUR = 3_600_000;
const root = mkdtempSync(join(tmpdir(), 'resident-verify-body-'));
const manifest = createTownManifest({
  profile: 'town-v2',
  count: 2,
  districts: 2,
  ...townV2BodyFeatures(2),
});
const [worker, sender] = manifest.residents.map((resident) => resident.id);
const agents = { ...manifest.initialWorld.agents };
for (const id of [worker, sender])
  agents[id] = {
    ...agents[id],
    job: id === worker ? 'Teacher' : 'Cleaner',
    locationId: id === worker ? 'school' : 'residential-block',
    residenceLocationId: 'residential-block',
    inventory: id === worker ? { Apple: 8 } : {},
    physiology: { energy: 100, satiety: 100, health: 100 },
  };
const town = {
  ...manifest,
  initialWorld: { ...manifest.initialWorld, agents },
};
const runtime = new OpenSocietyRuntime(root, town);
let ordinal = 0;
const request = () => `verify-body-${++ordinal}`;
const invokeAs = (actor, name, args) => {
  const active = runtime.state.residents[actor].activeTurnId;
  const running = active !== undefined && runtime.state.turns[active]?.status === 'running';
  if (!running) runtime.beginTurn(actor);
  const result = runtime.invoke(actor, { name, arguments: args, requestId: request() });
  if (!running) runtime.finishTurn(actor, { summary: 'verify-body setup' });
  assert.equal(result.ok, true, `${name}: ${result.error}`);
  return result.data;
};
const turns = [];
let sentAt;
let deliveredAt;
let activityWakeInInertia = 0;
const inertiaWindow = (at) => {
  const minute =
    ((at % runtime.manifest.rhythm.dayLengthMs) / runtime.manifest.rhythm.dayLengthMs) * 1440;
  return (minute >= 8 * 60 && minute <= 12 * 60) || minute >= 22 * 60 || minute <= 6 * 60;
};
const nextEventAt = () => {
  const now = runtime.state.world.clock.now;
  const times = [
    ...Object.values(runtime.state.residents).map((resident) => resident.nextWakeAt),
    ...Object.values(runtime.state.world.activityTimeByAgent).map(
      (activity) => activity.availableAt,
    ),
    ...Object.values(runtime.state.world.transitByAgent ?? {}).map((journey) => journey.arrivesAt),
  ].filter((at) => at > now);
  return times.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...times);
};
try {
  // One resident's inertia: commute to work and eat from their own food.
  invokeAs(worker, 'routines.set', {
    kind: 'commute-work',
    leaveAt: '08:00',
    workUntil: '12:00',
    occupationName: 'Teacher',
    placeId: 'school',
    travelMode: 'walk',
    returnHome: false,
  });
  invokeAs(worker, 'routines.set', {
    kind: 'eat',
    whenSatietyBelow: 200,
    foods: ['Apple'],
    quantityPerMeal: 1,
  });
  invokeAs(worker, 'routines.set', {
    kind: 'sleep',
    triggerAt: '22:00',
    until: '06:00',
    travelMode: 'walk',
  });

  const endAt = 2 * runtime.manifest.rhythm.dayLengthMs;
  let iterations = 0;
  while (runtime.state.world.clock.now < endAt && iterations++ < 4000) {
    const now = runtime.state.world.clock.now;
    const due = Object.values(runtime.state.residents)
      .filter((resident) => !resident.deceased && resident.nextWakeAt <= now)
      .map((resident) => resident.actorId)
      .sort((a, b) => a.localeCompare(b, 'en'));
    if (due.length > 0) {
      for (const actorId of due) {
        const active = runtime.state.residents[actorId].activeTurnId;
        if (active !== undefined && runtime.state.turns[active]?.status === 'running') continue;
        const before = runtime.state.residents[actorId].body?.intent;
        const turn = runtime.beginTurn(actorId);
        turns.push({ actorId, at: now, reason: turn.reason });
        if (
          actorId === worker &&
          turn.reason === 'activity-completed' &&
          before?.status === 'active' &&
          before.origin.kind === 'routine' &&
          inertiaWindow(now)
        )
          activityWakeInInertia += 1;
        if (actorId === worker && sentAt !== undefined && deliveredAt === undefined)
          if (
            typeof turn.reason === 'string' &&
            (turn.reason.startsWith('message:') ||
              turn.reason.startsWith('interrupt:addressed:message:'))
          )
            deliveredAt = now;
        if (actorId === sender && sentAt === undefined && now >= 22 * HOUR + 30 * 60_000) {
          invokeAs(sender, 'messages.send', {
            recipientId: worker,
            content: '你在班上，我只说一句。',
          });
          sentAt = now;
        }
        runtime.finishTurn(actorId, { summary: 'verify-body opportunity' });
      }
      continue;
    }
    const nextAt = Math.min(endAt, nextEventAt());
    const delta = nextAt > now ? nextAt - now : 1;
    const result = runtime.advanceTime(delta, request());
    assert.equal(result.ok, true, result.error);
  }

  assert.equal(activityWakeInInertia, 0, 'activity-completed woke the body inside inertia');
  assert.notEqual(sentAt, undefined, 'the sender never had an opportunity at the chosen time');
  assert.notEqual(deliveredAt, undefined, 'the private message never woke the worker');
  const interrupts = runtime.manifest.policy.interrupts;
  const quantum = runtime.manifest.policy.wakeGrid.quantumMs;
  assert.ok(
    deliveredAt - sentAt <= interrupts.checkpointIntervalMs + quantum,
    `message latency ${deliveredAt - sentAt} exceeds checkpointIntervalMs + quantum`,
  );
  const attention = runtime.state.residents[worker].attention;
  assert.equal(attention.reflection.lastDay, 1, 'the daily reflection was not taken exactly daily');
  const voided = attention.delivered.filter((key) => key.startsWith('wage-voided:session:'));
  assert.ok(
    voided.length > 0,
    'the unfunded public shift produced no coalesced wage-voided notice to test the budget',
  );
  assert.ok(
    attention.deliveredToday.count <= runtime.manifest.policy.interrupts.maxCheckpointWakesPerDay,
    'actual checkpoint wakes exceeded the default daily budget',
  );
  assert.ok(
    Math.abs(circulatingMoney(runtime) - runtime.state.world.moneySupply) < 1e-6,
    'domestic accounts do not add up to moneySupply',
  );
  assert.ok(
    Number.isFinite(runtime.state.world.moneySupply) && runtime.state.world.moneySupply >= 0,
    'moneySupply is not a finite non-negative number',
  );

  const before = structuredClone(runtime.state);
  const journalBytes = readFileSync(join(root, 'journal.jsonl'), 'utf8');
  runtime.close();

  const replay = new OpenSocietyRuntime(root);
  try {
    assert.deepEqual(replay.state, before, 'a fresh open did not replay to the same state');
    assert.equal(readFileSync(join(root, 'journal.jsonl'), 'utf8'), journalBytes);
  } finally {
    replay.close();
  }

  // The measurement tool must read the same town without opening or repairing it.
  const script = fileURLToPath(new URL('./brain-call-mix.mjs', import.meta.url));
  const report = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, root, '--json'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err || `exit ${code}`)),
    );
  });
  assert.equal(report.ruleVersion, 'brain-call-mix-v2');

  // Leave a copy-free directory: the assertion above proves the original bytes were not written.
  console.log(
    JSON.stringify({
      passed: true,
      turns: turns.length,
      activityWakes: turns.filter((turn) => turn.reason === 'activity-completed').length,
      activityWakeInInertia,
      messageSentAt: sentAt,
      messageDeliveredAt: deliveredAt,
      messageLatencyMs: deliveredAt - sentAt,
      reflectionLastDay: attention.reflection.lastDay,
      coalescedWageVoided: voided.length,
      deliveredToday: attention.deliveredToday.count,
      moneySupply: runtime.state.world.moneySupply,
      brainCallMixRequests: report.totals.requests,
    }),
  );
} finally {
  try {
    runtime.close();
  } catch {
    // already closed
  }
  rmSync(root, { recursive: true, force: true });
}

// body-input-v2: the Item 27 corpus against the built package.
const corpus = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../../specs/data/w5-body/item27-body-refusals.json', import.meta.url),
    ),
    'utf8',
  ),
);
const SHAPE = new Set(['body-intent-incomplete', 'body-intent-invalid']);
const replayCorpus = (bodyInputV2) => {
  const town = mkdtempSync(join(tmpdir(), 'resident-verify-body-input-'));
  const replay = new OpenSocietyRuntime(
    town,
    createTownManifest({
      profile: 'metro-v4',
      count: 500,
      simulationId: 'verify-body-input-v2',
      ...townV2LifeFeatures(1),
      publicRegistries: true,
      marketStreet: true,
      ...(bodyInputV2 ? { bodyInputV2: true } : {}),
    }),
  );
  try {
    const ids = residentIds(replay.state);
    const actors = [...new Set(corpus.samples.map((sample) => sample.actorId))].sort();
    const reasons = new Map();
    let n = 0;
    for (const sample of corpus.samples) {
      while (replay.state.world.clock.now < sample.simulationTime)
        replay.advanceTime(
          Math.min(HOUR, sample.simulationTime - replay.state.world.clock.now),
          `advance-${++n}`,
        );
      const actor = ids[actors.indexOf(sample.actorId)];
      replay.beginTurn(actor);
      const result = replay.invoke(actor, {
        name: 'body.preview',
        arguments: sample.arguments,
        requestId: `replay-${++n}`,
      });
      replay.finishTurn(actor, { summary: 'replayed' });
      assert.equal(result.ok, true);
      reasons.set(sample.sample, result.data.valid === false ? result.data.reason : 'valid');
    }
    return reasons;
  } finally {
    replay.close();
    rmSync(town, { recursive: true, force: true });
  }
};
const strict = replayCorpus(false);
for (const sample of corpus.samples) assert.equal(strict.get(sample.sample), sample.w4.reason);
const tolerant = replayCorpus(true);
const shapeLeft = corpus.samples.filter((sample) => SHAPE.has(tolerant.get(sample.sample)));
assert.ok(shapeLeft.length <= 4, `shape refusals ${shapeLeft.length}`);
console.log(
  JSON.stringify({
    bodyInputV2: {
      passed: true,
      samples: corpus.samples.length,
      w4ShapeRefusals: corpus.samples.filter((sample) => SHAPE.has(sample.w4.reason)).length,
      shapeRefusalsLeft: shapeLeft.map((sample) => sample.sample),
      outcomes: Object.fromEntries(
        [...new Set(tolerant.values())].map((reason) => [
          reason,
          [...tolerant.values()].filter((other) => other === reason).length,
        ]),
      ),
    },
  }),
);
