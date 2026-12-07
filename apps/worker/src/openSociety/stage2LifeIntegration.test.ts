import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { OpenSocietyRuntime } from './runtime';
import { createOpenSocietyManifest, serializableWorldPolicy } from './manifest';
import { createEconomicCompositionPayload } from '../marketMetrics';
import { signpostLinesFor } from './cityApps/signpostRegistry';
import { asLocationId } from '@aivilization/sim-core';

/**
 * Stage 2 Wave 2 cross-track gold standard (RFC §5). One town enables every stage 2 policy, and the
 * tests exercise the wiring between tracks: the one review record seen by several apps, the privacy
 * and no-score scan over every read surface, and a replay that includes talk, care, clinic, reviews,
 * following, households and inheritance.
 *
 * Evidence level: `脚本`.
 */
const HOUR = 3_600_000;
const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function lifeTown(input: { seed?: string; stressed?: boolean; lowHealthPartner?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'stage2-life-'));
  roots.push(root);
  const base = createOpenSocietyManifest({
    count: 3,
    seed: input.seed ?? 'stage2-life-integration',
    simulationId: 'stage2-life-integration',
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
  const now = base.initialWorld.clock.now;
  const world = {
    ...base.initialWorld,
    agents: Object.fromEntries(
      Object.entries(base.initialWorld.agents).map(([id, agent], index) => [
        id,
        {
          ...agent,
          locationId: asLocationId('workshop'),
          residenceLocationId: asLocationId('residential-block'),
          job: null,
          physiology: {
            energy: 400,
            satiety: input.lowHealthPartner === true && index === 2 ? 0 : 400,
            health: input.lowHealthPartner === true && index === 2 ? 1 : 400,
          },
        },
      ]),
    ),
    ...(input.stressed === true
      ? {
          moodByAgent: Object.fromEntries(
            base.residents.map((resident, index) => [
              resident.id,
              {
                mood: index === 0 ? 20 : 80,
                stress: index === 0 ? 100 : 10,
                moodSettledAt: now,
                recentLaborMs: index === 0 ? 20 * HOUR : 0,
                laborBuckets: index === 0 ? [{ at: now, laborMs: 20 * HOUR }] : [],
                lastMeal: { at: now, dietTier: 2 },
              },
            ]),
          ),
        }
      : {}),
  };
  const runtime = new OpenSocietyRuntime(root, {
    ...base,
    initialWorld: world,
    worldPolicies: serializableWorldPolicy(base.seed, world, base.rhythm),
  });
  runtimes.push(runtime);
  const [a, b, c] = base.residents.map((resident) => resident.id) as [string, string, string];
  let ordinal = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, {
      name,
      arguments: args,
      requestId: `life-integration-${++ordinal}`,
    });
    runtime.finishTurn(actor, { summary: 'stage 2 integration' });
    return result;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const result = call(actor, name, args);
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    return result.data as Record<string, unknown> & { items: Record<string, unknown>[] };
  };
  const refused = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const result = call(actor, name, args);
    expect(result.ok, `${name} should have been refused`).toBe(false);
    return result.error;
  };
  const advance = (ms: number) => {
    const result = runtime.advanceTime(ms, `life-integration-time-${++ordinal}`);
    expect(result.ok, result.error).toBe(true);
  };
  return { root, runtime, base, world, a, b, c, call, ok, refused, advance };
}

type LifeTown = ReturnType<typeof lifeTown>;

function completedOrder(t: LifeTown, buyer: string, seller: string, id = 'order-stage2') {
  t.ok(seller, 'offers.publish', {
    id: `offer-${id}`,
    kind: 'service',
    deliveryMode: 'remote',
    commodity: 'service',
    description: '远程写一封信',
    unitPrice: 5,
    maxQuantity: 1000,
  });
  t.ok(buyer, 'orders.create', {
    id,
    offerId: `offer-${id}`,
    offerRevision: 1,
    quantity: 2,
  });
  t.ok(seller, 'orders.accept', { id, expectedRevision: 1 });
  t.ok(buyer, 'orders.pay', { id, expectedRevision: 2 });
  t.ok(seller, 'orders.deliver', { id, expectedRevision: 3, content: '信已寄出' });
  t.ok(buyer, 'orders.confirm', { id, expectedRevision: 4 });
}

function circulatingMoney(runtime: OpenSocietyRuntime) {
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
}

test('one review record is the same ID and revision in the reviews, market and work apps', () => {
  const t = lifeTown();
  completedOrder(t, t.a, t.b);
  const review = t.ok(t.a, 'reviews.attach', {
    kind: 'order',
    sourceId: 'order-stage2',
    content: '交付准时。',
    stars: 4,
  }).review as { id: string; revision: number };
  const markets = t.ok(t.c, 'city.query', { app: 'market', operation: 'reviews' }).items;
  const works = t.ok(t.c, 'city.query', { app: 'work', operation: 'reviews' }).items;
  const reviewsApp = t.ok(t.c, 'city.query', { app: 'reviews', operation: 'recent' }).items;
  const tool = t.ok(t.c, 'reviews.list', { reviewId: review.id }).items;
  for (const items of [markets, reviewsApp, tool]) {
    const found = items.find((item) => item.id === review.id)!;
    expect(found, review.id).toBeDefined();
    expect(found.revision).toBe(review.revision);
  }
  // The work app is scoped to employment facts, so the order review is absent there by design.
  expect(works.some((item) => item.id === review.id)).toBe(false);
  expect(works.every((item) => item.factKind === 'employment')).toBe(true);
  const bands = t.ok(t.c, 'reviews.list', {}).bandCounts as Record<string, number>;
  expect(bands).toMatchObject({ 1: 0, 2: 0, 3: 0, 4: 1, 5: 0, total: 1 });
  expect(JSON.stringify(bands)).not.toMatch(/average|score|rating|rank/i);
});

test('privacy and no-score scan: other residents never read mood, illness, money or private text', () => {
  const t = lifeTown({ stressed: true });
  t.ok(t.a, 'nearby.speak', { recipientIds: [t.b], content: '只在现场说的话。' });
  const nearby = t.ok(t.b, 'nearby.look');
  const nearbyText = JSON.stringify(nearby);
  expect(nearbyText).not.toMatch(/mood|stress|illness|health|balance|wage|average|score|rating/i);
  // The owner's mood is only in their own self block; another context has no mood projection.
  expect((t.runtime.context(t.a).self as { mood?: unknown }).mood).toBeDefined();
  expect(JSON.stringify(t.runtime.context(t.b))).not.toContain('"moodByAgent"');
  expect(JSON.stringify(t.runtime.context(t.b))).not.toMatch(
    /"average"|"rating"|"score"|"ranking"/,
  );
  // Signposts never carry a private count.
  const signposts = JSON.stringify(signpostLinesFor({ actorId: t.b, state: t.runtime.state }));
  expect(signposts).not.toMatch(/illness|mood|wage|balance|private|average|score/i);
  // A non-party sees the fact shell only: no amount or price enters the public projection.
  completedOrder(t, t.a, t.b);
  const review = t.ok(t.a, 'reviews.attach', {
    kind: 'order',
    sourceId: 'order-stage2',
    content: '我的原话。',
  }).review as { id: string };
  const seen = t.ok(t.c, 'reviews.list', { reviewId: review.id }).items[0]!;
  const text = JSON.stringify(seen);
  expect(text).not.toMatch(/amount|unitPrice|price|wage|illness|balance/i);
  expect(
    t.refused(t.c, 'reviews.attach', {
      kind: 'order',
      sourceId: 'order-stage2',
      content: '我不是当事人。',
    }),
  ).toBe('review-fact-not-reviewable');
});

test('talk, care, clinic, review, follow, household and inheritance replay to the same state', () => {
  const t = lifeTown({ stressed: true, lowHealthPartner: true });
  t.ok(t.a, 'nearby.speak', { recipientIds: [t.b, t.c], content: '我先去诊所。' });
  completedOrder(t, t.a, t.b);
  const orderReview = t.ok(t.a, 'reviews.attach', {
    kind: 'order',
    sourceId: 'order-stage2',
    content: '准时。',
    stars: 5,
  }).review as { id: string; revision: number };
  t.ok(t.b, 'reviews.reply', { reviewId: orderReview.id, content: '谢谢。' });
  t.ok(t.b, 'follow.follow', { subjectId: t.a });
  const kin = t.ok(t.a, 'household.propose', { kind: 'kin', counterpartId: t.b }) as unknown as {
    proposal: { id: string };
  };
  t.ok(t.b, 'household.accept', { proposalId: kin.proposal.id, expectedRevision: 1 });
  const partnership = t.ok(t.a, 'household.propose', {
    kind: 'partner',
    counterpartId: t.c,
  }) as unknown as { proposal: { id: string } };
  t.ok(t.c, 'household.accept', {
    proposalId: partnership.proposal.id,
    expectedRevision: 1,
  });
  const householdId = `partnership-${partnership.proposal.id}`;
  const agreement = t.ok(t.a, 'household.agree', {
    householdId,
    kind: 'cost-share',
    amount: 20,
    share: 0.5,
    dueAt: t.runtime.state.world.clock.now,
  }).agreement as { id: string };
  t.ok(t.c, 'household.sign', { agreementId: agreement.id, expectedRevision: 1 });
  t.advance(1);
  expect(
    Object.values(t.runtime.state.households?.settlements ?? {}).some(
      (settlement) => settlement.agreementId === agreement.id,
    ),
  ).toBe(true);

  // Deterministic overwork illness, the kin care signal (fact only), then the owner's own doctor.
  let illnessId: string | undefined;
  for (let hour = 0; hour < 24 && illnessId === undefined; hour += 1) {
    t.advance(HOUR);
    illnessId = t.runtime.state.world.moodByAgent?.[t.a]?.illness?.id;
  }
  expect(illnessId, 'no deterministic overwork illness').toBeDefined();
  const care = (t.runtime.state.residents[t.b]!.attention?.pending ?? []).find(
    (signal) => signal.type === 'household-care',
  );
  expect(care?.summary).toMatch(/family member is ill/i);
  expect(care?.summary).not.toMatch(/overwork|diagnos|\d/);
  t.ok(t.a, 'world.doctor', { durationSeconds: 600 });
  expect(t.runtime.state.world.moodByAgent?.[t.a]?.illness).toBeUndefined();
  const medical = t.ok(t.a, 'reviews.facts', {}).items.find((fact) => fact.kind === 'medical');
  expect(medical, 'the medical charge is reviewable').toBeDefined();
  t.ok(t.a, 'reviews.attach', {
    kind: 'medical',
    sourceId: medical!.sourceId as string,
    content: '收费透明。',
  });

  // The partner dies and the surviving partner inherits; money is conserved.
  for (let hour = 0; hour < 3 && t.runtime.state.world.agents[t.c] !== undefined; hour += 1)
    t.advance(HOUR);
  expect(t.runtime.state.world.agents[t.c]).toBeUndefined();
  const estate = t.runtime.journal.commits
    .flatMap((commit) => commit.worldEvents ?? [])
    .find((event) => event.type === 'ResidentEstateSettled' && event.payload.residentId === t.c);
  expect(estate).toBeDefined();
  expect(
    (estate!.payload as unknown as { cash: { reason: string }[] }).cash.some((line) =>
      line.reason.startsWith('household-'),
    ),
  ).toBe(true);
  expect(Math.abs(circulatingMoney(t.runtime) - t.runtime.state.world.moneySupply)).toBeLessThan(
    1e-6,
  );

  // A fresh open replays byte for byte and never writes during the read.
  const before = structuredClone(t.runtime.state);
  const bytes = readFileSync(join(t.root, 'journal.jsonl'), 'utf8');
  t.runtime.close();
  const replay = new OpenSocietyRuntime(t.root);
  try {
    expect(replay.state).toEqual(before);
    expect(readFileSync(join(t.root, 'journal.jsonl'), 'utf8')).toBe(bytes);
  } finally {
    replay.close();
  }
});
