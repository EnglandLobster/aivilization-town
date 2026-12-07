import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import { emptyReviewStore } from '@aivilization/information';
import { serializableWorldPolicy } from './manifest';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { TOWN_LIFE_TERMS } from './townLifeTerms';
import { reviewEntries } from './reviews/reviewAdapters';

/**
 * attested-reviews-v1 through the resident command surface. Scripted mechanism evidence only: it
 * says nothing about whether model residents will review, reply or find any of it useful.
 */
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
function directory() {
  const root = mkdtempSync(join(tmpdir(), 'attested-reviews-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

type Ids = [string, string, string, string, string, string];
function town(input: { count?: number; attested?: boolean } = {}) {
  const root = directory();
  const count = input.count ?? 6;
  const m = createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count,
    seed: 'attested-reviews',
    initialization: 'settled',
    addressedWake: true,
    publicPayments: true,
    publicOffices: true,
    courts: true,
    publicRegistries: true,
    marketStreet: true,
    ...(input.attested === false ? {} : { attestedReviews: true }),
  });
  const [owner, worker, buyer, seller, mayor, judge] = m.residents.map((x) => x.id) as Ids;
  const places: Record<string, string> = {
    [owner]: 'workshop',
    [worker]: 'workshop',
    [buyer]: 'clinic',
    [seller]: 'town-square',
    [mayor]: 'town-square',
    [judge]: 'school',
  };
  const initialWorld = {
    ...m.initialWorld,
    agents: Object.fromEntries(
      Object.entries(m.initialWorld.agents).map(([id, agent]) => [
        id,
        {
          ...agent,
          locationId: asLocationId(places[id] ?? 'town-square'),
          balance: 1_000,
          job: null,
          physiology: { energy: 100, satiety: 100, health: id === buyer ? 50 : 100 },
        },
      ]),
    ),
  };
  const manifest = {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  };
  const r = new OpenSocietyRuntime(root, manifest);
  clean.push(() => r.close());
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `ar${++n}` });
    r.finishTurn(actor, { summary: 'scripted' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown> & { items?: Record<string, unknown>[] };
  };
  const refused = (actor: string, name: string, args: Record<string, unknown>) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name} should be refused`).toBe(false);
    return v.error;
  };
  const advanceTo = (at: number) => {
    while (r.state.world.clock.now < at)
      expect(
        r.advanceTime(Math.min(DAY, at - r.state.world.clock.now), `to-${at}-${r.state.revision}`)
          .ok,
      ).toBe(true);
  };
  const service = (id: string, price: number) =>
    ok(seller, 'offers.publish', {
      id,
      kind: 'service',
      deliveryMode: 'remote',
      commodity: 'service',
      description: 'A plain service.',
      unitPrice: price,
      maxQuantity: 10,
    });
  const paidOrder = (id: string, price: number, by = buyer) => {
    service(`${id}-offer`, price);
    ok(by, 'orders.create', {
      id,
      offerId: `${id}-offer`,
      offerRevision: 1,
      quantity: 1,
    });
    ok(seller, 'orders.accept', { id, expectedRevision: 1 });
    ok(by, 'orders.pay', { id, expectedRevision: 2 });
    return id;
  };
  const completedOrder = (id: string, price: number, by = buyer) => {
    paidOrder(id, price, by);
    ok(seller, 'orders.deliver', { id, expectedRevision: 3, content: 'Done.' });
    ok(by, 'orders.confirm', { id, expectedRevision: 4 });
    return id;
  };
  const election = () => {
    ok(mayor, 'governance.stand', { office: 'mayor', statement: 'I will serve.' });
    ok(judge, 'governance.stand', { office: 'judge', statement: 'I will judge.' });
    for (const voter of [owner, worker, buyer, seller])
      for (const [office, candidate] of [
        ['mayor', mayor],
        ['judge', judge],
      ] as const)
        ok(voter, 'governance.elect', { office, candidate });
    advanceTo(DAY);
    expect(r.state.world.publicGovernance!.authority.offices!.seats.mayor!.holder?.residentId).toBe(
      mayor,
    );
    expect(r.state.world.publicGovernance!.authority.offices!.seats.judge!.holder?.residentId).toBe(
      judge,
    );
  };
  return {
    root,
    r,
    ids: { owner, worker, buyer, seller, mayor, judge },
    call,
    ok,
    refused,
    advanceTo,
    service,
    paidOrder,
    completedOrder,
    election,
  };
}
test('order facts: eligible parties, one record per fact, one reply, same id and revision in every view, and a privacy whitelist', () => {
  const t = town();
  const { buyer, seller, worker } = t.ids;
  const order = t.completedOrder('order-1', 8);
  // A second buyer reviews the same seller; the counts are exact and never averaged.
  const second = t.completedOrder('order-2', 5, worker);

  // The familiar market command writes the unified store when the switch is on.
  const buyerReview = t.ok(buyer, 'orders.review', {
    orderId: order,
    content: 'Arrived as described.',
    stars: 5,
  });
  const review = buyerReview.review as Record<string, unknown>;
  expect(review).toMatchObject({
    source: 'attested-reviews-v1',
    authorId: buyer,
    subjectId: seller,
    revision: 1,
    content: 'Arrived as described.',
    stars: 5,
  });
  expect(review.fact).toMatchObject({ kind: 'order', sourceId: order });
  expect((review.fact as Record<string, unknown>).fields).toEqual({ status: 'completed' });
  const reviewId = review.id as string;
  expect(reviewId).toMatch(/^attested-review-1$/);

  expect(
    t.refused(buyer, 'reviews.attach', {
      kind: 'order',
      sourceId: order,
      content: 'Again.',
    }),
  ).toBe('review-already-attached');
  expect(
    t.refused(t.ids.mayor, 'reviews.attach', {
      kind: 'order',
      sourceId: order,
      content: 'Not mine.',
    }),
  ).toBe('review-fact-not-reviewable');
  expect(
    t.refused(buyer, 'reviews.attach', {
      kind: 'order',
      sourceId: 'order-does-not-exist',
      content: 'No such fact.',
    }),
  ).toBe('review-fact-not-reviewable');
  expect(
    t.refused(buyer, 'reviews.attach', {
      kind: 'order',
      sourceId: order,
      content: 'Bad stars.',
      stars: 6,
    }),
  ).toBe('invalid-number:stars');

  // Only the reviewed party replies, once.
  expect(t.refused(worker, 'reviews.reply', { reviewId, content: 'Not mine to answer.' })).toBe(
    'only-the-reviewed-party-may-reply',
  );
  t.ok(seller, 'orders.reply', { reviewId, content: 'Thank you.' });
  expect(t.refused(seller, 'reviews.reply', { reviewId, content: 'Again.' })).toBe(
    'review-already-replied',
  );
  expect(t.refused(seller, 'orders.review-reply', { reviewId, content: 'Alias again.' })).toBe(
    'review-already-replied',
  );

  // The same record, the same id and revision, from every view: subject, exact fact, author, whole town.
  const bySubject = t.ok(worker, 'reviews.list', { subjectId: seller });
  const byFact = t.ok(worker, 'reviews.list', { factKind: 'order', factSourceId: order });
  const byAuthor = t.ok(worker, 'reviews.list', { authorId: buyer });
  const whole = t.ok(worker, 'orders.reviews', { sellerId: seller });
  for (const data of [bySubject, byFact, byAuthor, whole]) {
    const entry = (data.items as Record<string, unknown>[]).find((x) => x.id === reviewId)!;
    expect(entry).toMatchObject({ id: reviewId, revision: 1, subjectId: seller, authorId: buyer });
  }
  expect(bySubject.bandCounts).toMatchObject({ '1': 0, '2': 0, '3': 0, '4': 0, '5': 1, total: 1 });
  expect(JSON.stringify(bySubject.items)).not.toMatch(/average|score|rating|rank/);
  expect(JSON.stringify(bySubject.items)).not.toMatch(
    /unitPrice|"amount"|"paid"|"refunded"|"wage"/,
  );
  // The fact projection for a non-party carries no amount, price or commodity.
  const outsider = t.ok(t.ids.mayor, 'reviews.list', {
    factKind: 'order',
    factSourceId: order,
  });
  const outsiderEntry = (outsider.items as Record<string, unknown>[]).find(
    (x) => x.id === reviewId,
  )!;
  expect((outsiderEntry.fact as Record<string, unknown>).fields).toEqual({});
  expect(JSON.stringify(outsider.items)).not.toMatch(
    /unitPrice|"amount"|"paid"|"refunded"|commodity/,
  );

  // A seller can review the buyer on the same order; another order adds a 3-star band.
  t.ok(seller, 'reviews.attach', {
    kind: 'order',
    sourceId: order,
    content: 'A straightforward buyer.',
    stars: 4,
  });
  const secondReview = t.ok(worker, 'reviews.attach', {
    kind: 'order',
    sourceId: second,
    content: 'Fine service.',
    stars: 3,
  });
  // The second alias writes the unified reply record too.
  t.ok(seller, 'orders.review-reply', {
    reviewId: (secondReview.review as Record<string, unknown>).id,
    content: 'Thank you as well.',
  });
  expect(t.ok(buyer, 'reviews.list', { subjectId: seller }).bandCounts).toMatchObject({
    '3': 1,
    '5': 1,
    total: 2,
  });
  // The market query sees the same records, and no unified review was also written as a legacy one.
  expect(
    (t.ok(buyer, 'orders.reviews', { sellerId: seller }).items as Record<string, unknown>[]).filter(
      (x) => x.id === reviewId,
    ),
  ).toHaveLength(1);
  expect(Object.values(t.r.state.world.residentCommerce!.market!.reviews)).toHaveLength(0);

  // A cancelled-after-payment order is a commercial fact too, with its own status and no money
  // field in the review projection.
  t.paidOrder('cancelled-order', 4);
  t.ok(buyer, 'orders.cancel', { id: 'cancelled-order', expectedRevision: 3 });
  const cancelled = t.ok(buyer, 'reviews.attach', {
    kind: 'order',
    sourceId: 'cancelled-order',
    content: 'The order was cancelled after payment.',
  });
  expect((cancelled.review as Record<string, unknown>).fact).toMatchObject({
    kind: 'order',
    sourceId: 'cancelled-order',
    fields: { status: 'cancelled' },
  });

  // A refunded order is the same kind with its own recorded status.
  t.paidOrder('refunded-order', 3);
  t.ok(seller, 'orders.refund', { id: 'refunded-order', expectedRevision: 3, amount: 3 });
  const refunded = t.ok(buyer, 'reviews.attach', {
    kind: 'order',
    sourceId: 'refunded-order',
    content: 'The seller refunded the payment.',
  });
  expect((refunded.review as Record<string, unknown>).fact).toMatchObject({
    kind: 'order',
    sourceId: 'refunded-order',
    fields: { status: 'refunded' },
  });
});

test('old market-street-v1 reviews stay in commerce, are visible through the read-only adapter and are never copied', () => {
  const t = town({ attested: false });
  const { buyer, seller } = t.ids;
  const order = t.completedOrder('legacy-order', 7);
  t.ok(buyer, 'orders.review', {
    orderId: order,
    content: 'A legacy review in the old street.',
    stars: 5,
  });
  expect(t.r.state.reviews).toBeUndefined();
  expect(t.r.state.reviewFacts).toBeUndefined();
  const legacy = t.r.state.world.residentCommerce!.market!.reviews;
  expect(Object.values(legacy)).toHaveLength(1);

  // The adapter used by the reviews app on an enabled town sees the old review, but the unified
  // store is still empty: the read-only merge copies nothing.
  const enabled = Object.fromEntries(
    Object.entries({
      ...t.r.state,
      attestedReviews: TOWN_LIFE_TERMS.attestedReviews,
      reviews: emptyReviewStore(),
    }).filter(([key]) => key !== 'reviewFacts'),
  ) as typeof t.r.state;
  const entries = reviewEntries(enabled, seller);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({
    id: 'review-1',
    source: 'market-street-v1',
    subjectId: seller,
    authorId: buyer,
    revision: 1,
    stars: 5,
  });
  expect(Object.keys(enabled.reviews!.reviews)).toHaveLength(0);
  expect(Object.keys(enabled.reviews!.replies)).toHaveLength(0);

  // The town without the switch keeps its exact state and journal bytes, and carries no review
  // slice at all.
  const before = structuredClone(t.r.state);
  const bytes = readFileSync(join(t.root, 'journal.jsonl'));
  t.r.close();
  const reopened = new OpenSocietyRuntime(t.root);
  clean.push(() => reopened.close());
  expect(reopened.state).toEqual(before);
  expect(readFileSync(join(t.root, 'journal.jsonl'))).toEqual(bytes);
  expect(reopened.state.reviews).toBeUndefined();
  expect(reopened.state.reviewFacts).toBeUndefined();
});

test('employment and medical facts: only a party may attach; a non-party learns nothing and cannot review', () => {
  const t = town();
  const { owner, worker, buyer, seller } = t.ids;
  t.ok(owner, 'world.found_enterprise', {
    enterpriseId: 'firm',
    name: 'A small firm',
    occupationName: 'Maker',
    initialCapital: 100,
    maxEmployees: 3,
  });
  t.ok(owner, 'world.post_job', { enterpriseId: 'firm', wageOffer: 10, openSlots: 3 });
  t.ok(worker, 'world.join_enterprise', { enterpriseId: 'firm' });
  t.ok(owner, 'world.layoff_employee', { enterpriseId: 'firm', employeeAgentId: worker });
  t.ok(buyer, 'world.doctor', { durationSeconds: 600 });

  const workerFacts = t.ok(worker, 'reviews.facts', { kind: 'employment' }).items!;
  expect(workerFacts).toHaveLength(2);
  expect(workerFacts.map((fact) => fact.reviewSubjectId)).toEqual([owner, owner]);
  const hired = workerFacts.find((fact) => (fact as { occurredAt: number }).occurredAt >= 0)!;
  const jobFact = hired.sourceId as string;
  t.ok(worker, 'reviews.attach', {
    kind: 'employment',
    sourceId: jobFact,
    content: 'Clear terms at the start.',
  });
  expect(
    t.refused(worker, 'reviews.attach', {
      kind: 'employment',
      sourceId: jobFact,
      content: 'Duplicate.',
    }),
  ).toBe('review-already-attached');
  expect(
    t.refused(seller, 'reviews.attach', {
      kind: 'employment',
      sourceId: jobFact,
      content: 'Not my employment.',
    }),
  ).toBe('review-fact-not-reviewable');
  expect(
    t.refused(worker, 'reviews.attach', {
      kind: 'employment',
      sourceId: 'employment-does-not-exist',
      content: 'No fact.',
    }),
  ).toBe('review-fact-not-reviewable');

  // The employer representative is a party too and reviews the worker.
  t.ok(owner, 'reviews.attach', {
    kind: 'employment',
    sourceId: jobFact,
    content: 'Reliable while here.',
  });
  const nonParty = t.ok(seller, 'reviews.facts', { kind: 'employment' });
  expect(nonParty.items).toEqual([]);
  // Reviews themselves are public; the non-party sees the parties and the day, but no wage or
  // other private field of the employment fact.
  const outsider = t.ok(seller, 'reviews.list', { factKind: 'employment', factSourceId: jobFact });
  expect(outsider.items).toHaveLength(2);
  for (const entry of outsider.items!)
    expect((entry.fact as Record<string, unknown>).fields).toEqual({});
  expect(JSON.stringify(outsider.items)).not.toMatch(/wage|amount|salary|paid|balance/);

  const medicalFacts = t.ok(buyer, 'reviews.facts', { kind: 'medical' }).items!;
  expect(medicalFacts).toHaveLength(1);
  const medical = medicalFacts[0]!;
  expect(medical).toMatchObject({ kind: 'medical', reviewSubjectId: 'public-service:healthcare' });
  t.ok(buyer, 'reviews.attach', {
    kind: 'medical',
    sourceId: medical.sourceId,
    content: 'The clinic was careful.',
  });
  expect(
    t.refused(buyer, 'reviews.attach', {
      kind: 'medical',
      sourceId: medical.sourceId,
      content: 'Again.',
    }),
  ).toBe('review-already-attached');
  expect(
    t.refused(seller, 'reviews.attach', {
      kind: 'medical',
      sourceId: medical.sourceId,
      content: 'Not my visit.',
    }),
  ).toBe('review-fact-not-reviewable');
  const medicalList = t.ok(buyer, 'reviews.list', {
    factKind: 'medical',
    factSourceId: medical.sourceId,
  });
  expect(medicalList.items).toHaveLength(1);
  expect(JSON.stringify(medicalList.items)).not.toMatch(
    /amount|price|balance|wage|condition|illness/,
  );
  expect(
    JSON.stringify(
      t.ok(seller, 'reviews.list', { factKind: 'medical', factSourceId: medical.sourceId }).items,
    ),
  ).not.toMatch(/amount|price|balance|wage|condition|illness/);
});

test('public facts: office acts, rulings and public registrations are reviewable by living residents, never by self', () => {
  const t = town();
  const { buyer, seller, mayor, judge, owner } = t.ids;
  t.election();
  const act = t.ok(mayor, 'governance.act', {
    office: 'mayor',
    action: {
      kind: 'pay',
      source: { kind: 'treasury' },
      recipient: { kind: 'resident', id: seller },
      amount: 1,
      purpose: 'A small public payment.',
    },
    text: 'For the record.',
  });
  const officeActId = act.id as string;
  expect(officeActId).toMatch(/^office-act-/);

  const caseOrder = t.paidOrder('case-order', 10);
  t.ok(buyer, 'courts.file', {
    recordKind: 'order',
    recordId: caseOrder,
    claim: 'The service was not delivered.',
    remedySought: 'A ruling.',
  });
  t.ok(judge, 'courts.rule', { id: 'case-1', expectedRevision: 1, remedy: 'dismiss' });

  t.ok(buyer, 'registers.create', {
    id: 'public-register',
    title: 'Public register',
    visibility: 'public',
    readers: [],
    editors: [],
    fields: { note: 'string' },
  });
  t.ok(buyer, 'records.put', {
    registerId: 'public-register',
    key: 'row-1',
    expectedRevision: 0,
    values: { note: 'an entry' },
  });

  // Any living resident may review a public office act; the act's holder may not review themself.
  const officeFacts = t.ok(seller, 'reviews.facts', { kind: 'office-act' }).items!;
  expect(officeFacts.some((fact) => fact.sourceId === officeActId)).toBe(true);
  t.ok(seller, 'reviews.attach', {
    kind: 'office-act',
    sourceId: officeActId,
    content: 'The payment was recorded in the open.',
  });
  expect(
    t.refused(mayor, 'reviews.attach', {
      kind: 'office-act',
      sourceId: officeActId,
      content: 'My own act.',
    }),
  ).toBe('review-fact-not-reviewable');
  const officeReview = t.ok(seller, 'reviews.list', { subjectId: mayor }).items![0]!;
  t.ok(mayor, 'reviews.reply', {
    reviewId: officeReview.id,
    content: 'It was a lawful act.',
  });
  expect(t.refused(mayor, 'reviews.reply', { reviewId: officeReview.id, content: 'Again.' })).toBe(
    'review-already-replied',
  );

  // A ruling is public too; the judge is the reviewed party.
  const rulingFacts = t.ok(seller, 'reviews.facts', { kind: 'ruling' }).items!;
  expect(rulingFacts).toHaveLength(1);
  expect(rulingFacts[0]).toMatchObject({ sourceId: 'case-1', reviewSubjectId: judge });
  t.ok(seller, 'reviews.attach', {
    kind: 'ruling',
    sourceId: 'case-1',
    content: 'The case was dismissed in public.',
  });
  expect(
    t.refused(judge, 'reviews.attach', {
      kind: 'ruling',
      sourceId: 'case-1',
      content: 'My own ruling.',
    }),
  ).toBe('review-fact-not-reviewable');
  const rulingReview = t.ok(seller, 'reviews.list', { subjectId: judge }).items![0]!;
  expect(JSON.stringify(rulingReview)).not.toMatch(/amount|payment|escrow|toClaimant|shortfall/);
  t.ok(judge, 'reviews.reply', {
    reviewId: rulingReview.id,
    content: 'The record speaks for itself.',
  });

  // A public registration is public; its registrar (the creator) may not review themself.
  const registryFacts = t.ok(seller, 'reviews.facts', { kind: 'registry' }).items!;
  expect(registryFacts.some((fact) => fact.sourceId === 'public-register/row-1')).toBe(true);
  t.ok(seller, 'reviews.attach', {
    kind: 'registry',
    sourceId: 'public-register/row-1',
    content: 'Registered as written.',
  });
  expect(
    t.refused(buyer, 'reviews.attach', {
      kind: 'registry',
      sourceId: 'public-register/row-1',
      content: 'My own entry.',
    }),
  ).toBe('review-fact-not-reviewable');
  const registryReview = t.ok(owner, 'reviews.list', { subjectId: buyer }).items![0]!;
  t.ok(buyer, 'reviews.reply', {
    reviewId: registryReview.id,
    content: 'It is on the public register.',
  });

  // Replay rebuilds every review and its id/revision exactly.
  const before = structuredClone(t.r.state);
  const bytes = readFileSync(join(t.root, 'journal.jsonl'));
  t.r.close();
  const reopened = new OpenSocietyRuntime(t.root);
  clean.push(() => reopened.close());
  expect(reopened.state).toEqual(before);
  expect(readFileSync(join(t.root, 'journal.jsonl'))).toEqual(bytes);
  expect(Object.keys(reopened.state.reviews!.reviews).sort()).toEqual(
    Object.keys(before.reviews!.reviews).sort(),
  );
});
