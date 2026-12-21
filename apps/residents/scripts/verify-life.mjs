// Stage 2 Wave 2 acceptance: one small town on `--life` lives through the whole human loop.
//
// Two residents are in the same place and one speaks to others face to face. One of them is
// overworked, falls ill deterministically, and sees a doctor themselves: the clinic is paid, the
// illness ends and efficiency recovers. An order is completed and reviewed (the reviewed party
// answers once), a medical charge is reviewed as a non-order fact, a follow edge is added, a
// partnership and a kin link are registered, a cost share is settled, and a partner dies so the
// survivor inherits under the registered order. Finally the script asserts conservation, replay
// byte equality, no calculated score anywhere, and that brain-call-mix.mjs reports every stage 2
// metric non-zero.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import {
  OpenSocietyRuntime,
  createEconomicCompositionPayload,
  createOpenSocietyManifest,
  serializableWorldPolicy,
} from '@aivilization/worker';
import { SMALL_COUNTY_TEST_DEFINITION } from '@aivilization/worker/test-fixtures';

const HOUR = 3_600_000;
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

const root = mkdtempSync(join(tmpdir(), 'resident-verify-life-'));
const base = createOpenSocietyManifest({
  definition: SMALL_COUNTY_TEST_DEFINITION,
  count: 3,
  seed: 'verify-life-stage2',
  simulationId: 'verify-life-stage2',
  continuity: true,
  elapsedRest: true,
  messagePacing: true,
  wakeGrid: true,
  interrupts: true,
  publicRegistries: true,
  marketStreet: true,
  vitality: true,
  nearby: true,
  mood: true,
  cityLedgers: true,
  attestedReviews: true,
  follow: true,
  household: true,
});
const [speaker, friend, partner] = base.residents.map((resident) => resident.id);
const now = base.initialWorld.clock.now;
const world = {
  ...base.initialWorld,
  agents: Object.fromEntries(
    Object.entries(base.initialWorld.agents).map(([id, agent]) => [
      id,
      {
        ...agent,
        locationId: 'workshop',
        residenceLocationId: 'residential-block',
        job: null,
        // The partner begins a step from death so the inheritance happens after every command
        // below; the speaker is overworked and stressed from the seed.
        physiology: {
          energy: 400,
          satiety: id === partner ? 0 : 400,
          health: id === partner ? 1 : 400,
        },
      },
    ]),
  ),
  moodByAgent: Object.fromEntries(
    base.residents.map((resident) => [
      resident.id,
      {
        mood: resident.id === speaker ? 20 : 80,
        stress: resident.id === speaker ? 100 : 10,
        moodSettledAt: now,
        recentLaborMs: resident.id === speaker ? 20 * HOUR : 0,
        laborBuckets: resident.id === speaker ? [{ at: now, laborMs: 20 * HOUR }] : [],
        lastMeal: { at: now, dietTier: 2 },
      },
    ]),
  ),
};
const runtime = new OpenSocietyRuntime(root, {
  ...base,
  initialWorld: world,
  worldPolicies: serializableWorldPolicy(base.seed, world, base.rhythm),
});
let ordinal = 0;
const request = () => `verify-life-${++ordinal}`;
const call = (actor, name, args = {}) => {
  const active = runtime.state.residents[actor].activeTurnId;
  const running = active !== undefined && runtime.state.turns[active]?.status === 'running';
  if (!running) runtime.beginTurn(actor);
  const result = runtime.invoke(actor, { name, arguments: args, requestId: request() });
  if (!running) runtime.finishTurn(actor, { summary: 'verify-life' });
  return result;
};
const ok = (actor, name, args = {}) => {
  const result = call(actor, name, args);
  assert.equal(result.ok, true, `${name}: ${result.error}`);
  return result.data;
};
const refused = (actor, name, args = {}) => {
  const result = call(actor, name, args);
  assert.equal(result.ok, false, `${name} was expected to be refused`);
  return result.error;
};
const advance = (ms) => {
  const result = runtime.advanceTime(ms, request());
  assert.equal(result.ok, true, result.error);
};

try {
  // 1. Residents in the same place: one speaks face to face; an empty statement is refused.
  const nearby = ok(speaker, 'nearby.look');
  assert.ok(
    nearby.people.some((person) => person.residentId === friend),
    'the friend is not here',
  );
  const spoken = ok(speaker, 'nearby.speak', {
    recipientIds: [friend, partner],
    content: '我先去趟诊所，回来再聊。',
  });
  assert.ok(spoken.id, 'no in-person statement was recorded');
  assert.equal(
    refused(friend, 'nearby.speak', { recipientIds: [speaker], content: '' }),
    'empty-statement',
  );

  // 2. An order, completed, gives a party fact both sides can act on.
  ok(friend, 'offers.publish', {
    id: 'offer-live',
    kind: 'service',
    deliveryMode: 'remote',
    commodity: 'service',
    description: '远程写一封信',
    unitPrice: 5,
    maxQuantity: 1000,
  });
  ok(speaker, 'orders.create', {
    id: 'order-live',
    offerId: 'offer-live',
    offerRevision: 1,
    quantity: 2,
  });
  ok(friend, 'orders.accept', { id: 'order-live', expectedRevision: 1 });
  ok(speaker, 'orders.pay', { id: 'order-live', expectedRevision: 2 });
  ok(friend, 'orders.deliver', { id: 'order-live', expectedRevision: 3, content: '信已寄出' });
  ok(speaker, 'orders.confirm', { id: 'order-live', expectedRevision: 4 });

  // 3. One shared review record: an order fact reviewed by the buyer and answered by the seller.
  const orderReview = ok(speaker, 'reviews.attach', {
    kind: 'order',
    sourceId: 'order-live',
    content: '信写得认真，交付也准时。',
    stars: 5,
  }).review;
  ok(friend, 'reviews.reply', { reviewId: orderReview.id, content: '谢谢，下次还写。' });

  // 4. Following a resident is a public edge; the list carries only the edge and counts.
  ok(friend, 'follow.follow', { subjectId: speaker });
  const following = ok(friend, 'follow.list');
  assert.ok(following.following.items.includes(speaker), 'the public follow edge is missing');

  // 5. Households: a kin link for the care signal, a partnership for succession, one cost share.
  const kin = ok(speaker, 'household.propose', { kind: 'kin', counterpartId: friend });
  ok(friend, 'household.accept', { proposalId: kin.proposal.id, expectedRevision: 1 });
  const partnership = ok(speaker, 'household.propose', { kind: 'partner', counterpartId: partner });
  ok(partner, 'household.accept', { proposalId: partnership.proposal.id, expectedRevision: 1 });
  const householdId = `partnership-${partnership.proposal.id}`;
  const agreement = ok(speaker, 'household.agree', {
    householdId,
    kind: 'cost-share',
    amount: 20,
    share: 0.5,
    dueAt: runtime.state.world.clock.now,
  }).agreement;
  ok(partner, 'household.sign', { agreementId: agreement.id, expectedRevision: 1 });
  advance(1);
  const settlement = Object.values(runtime.state.households?.settlements ?? {}).find(
    (entry) => entry.agreementId === agreement.id,
  );
  assert.ok(settlement, 'the cost share never settled in one commit');

  // 6. The overworked speaker falls ill deterministically, is signalled, and sees a doctor alone.
  const beforeIll = runtime.state.world.moneySupply;
  let illnessAt;
  for (let hour = 0; hour < 24 && illnessAt === undefined; hour += 1) {
    advance(HOUR);
    if (runtime.state.world.moodByAgent?.[speaker]?.illness !== undefined) illnessAt = hour;
  }
  assert.notEqual(illnessAt, undefined, 'overwork and stress did not produce an illness');
  const illness = runtime.state.world.moodByAgent[speaker].illness;
  assert.equal(illness.trigger, 'overwork');
  const ownerSignal = (runtime.state.residents[speaker].attention?.pending ?? []).find(
    (signal) => signal.type === 'illness',
  );
  assert.equal(ownerSignal?.urgency, 'immediate', 'the owner got no immediate illness signal');
  // The registered kin is told only that a family member may need care, never the condition.
  const careSignal = (runtime.state.residents[friend].attention?.pending ?? []).find(
    (signal) => signal.type === 'household-care',
  );
  assert.ok(careSignal, 'the registered kin got no care checkpoint signal');
  assert.match(careSignal.summary, /family member is ill/i);
  assert.doesNotMatch(
    careSignal.summary,
    /overwork|diagnos|illness:|\d/iu,
    'the care signal leaked private condition detail',
  );
  const beforeDoctor = runtime.state.world.agents[speaker].balance;
  ok(speaker, 'world.doctor', { durationSeconds: 600 });
  assert.equal(runtime.state.world.moodByAgent[speaker].illness, undefined);
  assert.ok(runtime.state.world.moneySupply < beforeIll, 'the clinic treatment was not charged');
  assert.ok(
    runtime.state.world.agents[speaker].balance < beforeDoctor,
    'the doctor visit was free',
  );

  // 7. A medical charge is a non-order fact the patient alone may review.
  const medicalFact = ok(speaker, 'reviews.facts', {}).items.find(
    (fact) => fact.kind === 'medical',
  );
  assert.ok(medicalFact, 'the medical charge is not reviewable');
  ok(speaker, 'reviews.attach', {
    kind: 'medical',
    sourceId: medicalFact.sourceId,
    content: '看诊过程清楚，收费也透明。',
    stars: 4,
  });

  // 8. Same record through the reviews, market and work app views, and through the review tool.
  const viaReviews = ok(friend, 'city.query', { app: 'reviews', operation: 'recent' }).items.find(
    (item) => item.id === orderReview.id,
  );
  const viaMarket = ok(friend, 'city.query', { app: 'market', operation: 'reviews' }).items.find(
    (item) => item.id === orderReview.id,
  );
  const viaWork = ok(friend, 'city.query', { app: 'work', operation: 'reviews' }).items;
  const viaTool = ok(friend, 'reviews.list', { reviewId: orderReview.id }).items[0];
  for (const [label, record] of [
    ['reviews app', viaReviews],
    ['market app', viaMarket],
    ['reviews tool', viaTool],
  ]) {
    assert.equal(record?.id, orderReview.id, `${label} returned another record`);
    assert.equal(record?.revision, orderReview.revision, `${label} returned another revision`);
  }
  assert.equal(viaReviews.reply.content, '谢谢，下次还写。');
  assert.equal(
    viaWork.some((item) => item.id === orderReview.id),
    false,
    'the work app must not carry an order review',
  );

  // 9. The partner dies (health was a step from zero); the survivor inherits under the order.
  for (let hour = 0; hour < 3 && runtime.state.world.agents[partner] !== undefined; hour += 1)
    advance(HOUR);
  assert.equal(runtime.state.world.agents[partner], undefined, 'the partner did not die');
  const estate = runtime.journal.commits
    .flatMap((commit) => commit.worldEvents ?? [])
    .find(
      (event) => event.type === 'ResidentEstateSettled' && event.payload.residentId === partner,
    );
  assert.ok(estate, 'no estate settlement was recorded for the partner');
  assert.ok(
    estate.payload.cash.some((line) => line.reason === 'household-partner'),
    'the partner estate did not pass to the surviving partner',
  );
  assert.ok(
    runtime.state.world.agents[speaker].balance > world.agents[speaker].balance,
    'the surviving partner did not receive the estate cash',
  );

  // 10. Conservation, no calculated score, and mood only in each owner's own self view.
  assert.ok(
    Math.abs(circulatingMoney(runtime) - runtime.state.world.moneySupply) < 1e-6,
    'domestic accounts do not add up to moneySupply',
  );
  const contexts = [speaker, friend].map((id) => JSON.stringify(runtime.context(id)));
  for (const text of contexts) {
    assert.doesNotMatch(
      text,
      /averageRating|"average"|"rating"|"score"|"ranking"|"recommendation"|"affinity"/i,
    );
  }
  assert.doesNotMatch(
    contexts[1],
    new RegExp(illness.id, 'i'),
    'another context names the illness',
  );
  assert.doesNotMatch(contexts[1], /"trigger":"overwork"/, 'another context names the trigger');
  assert.ok(runtime.context(speaker).self.mood, 'the owner has no mood in their own self view');
  assert.ok(runtime.context(friend).self.mood, 'the kin has no mood in their own self view');
  assert.equal(
    JSON.stringify(runtime.context(friend)).includes('"moodByAgent"'),
    false,
    'another resident context carries the raw mood projection',
  );
  assert.equal(
    runtime.context(friend).self.mood.mood.mood,
    runtime.state.world.moodByAgent[friend].mood,
  );

  // 11. Replay from genesis is byte-identical and the journal is not modified by opening.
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

  // 12. The measurement tool reads the same directory and reports every stage 2 metric non-zero.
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
  assert.ok(report.stage2.faceToFace.inPerson > 0, 'brain-call-mix saw no face-to-face talk');
  assert.ok(report.stage2.clinic.revenue > 0, 'brain-call-mix saw no clinic revenue');
  assert.ok(report.stage2.reviews.nonOrderFacts > 0, 'brain-call-mix saw no non-order review');
  assert.ok(report.stage2.follow.edgeOperations > 0, 'brain-call-mix saw no follow edge');
  assert.ok(
    report.stage2.household.registrations > 0,
    'brain-call-mix saw no household registration',
  );
  assert.ok(report.stage2.household.costShareSettlements > 0, 'brain-call-mix saw no cost share');
  assert.ok(report.stage2.household.successionTriggers > 0, 'brain-call-mix saw no succession');

  console.log(
    JSON.stringify({
      passed: true,
      illnessStartedAtHour: illnessAt,
      inPerson: report.stage2.faceToFace.inPerson,
      clinicRevenue: report.stage2.clinic.revenue,
      nonOrderReviews: report.stage2.reviews.nonOrderFacts,
      followOperations: report.stage2.follow.edgeOperations,
      householdRegistrations: report.stage2.household.registrations,
      costShareSettlements: report.stage2.household.costShareSettlements,
      successionTriggers: report.stage2.household.successionTriggers,
      moneySupply: runtime.state.world.moneySupply,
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
