import { stableJson } from './journal';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import type { WorldCommandPolicies } from '@aivilization/world';
import { createEconomicCompositionPayload } from '../marketMetrics';
import { digest, OpenSocietyJournal } from './journal';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import { buildTownReference } from './townReference';
import type { OpenSocietyState } from './types';

/** v0's founding court terms (the town definition's `institutions.courts`). */
const FOUNDING_COURT_TERMS = TOWN_DEFINITION_V0.institutions.courts!;

/**
 * town-courts-v1 and town-archive-v1 through the resident command surface. Scripted mechanism
 * evidence only: it says nothing about whether model residents will sue, judge or read history.
 */
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const STORAGE = { segmentBytes: 16 * 1024, snapshotBytes: 1 };
const DAY = 86_400_000;
function directory() {
  const root = mkdtempSync(join(tmpdir(), 'courts-archive-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function totalMoney(s: OpenSocietyState) {
  const c = createEconomicCompositionPayload({
    projection: s.world,
    recordedAt: s.world.clock.now,
  }).composition;
  return (
    c.agents +
    c.enterprises +
    c.treasury +
    c.bank +
    (c.collectives ?? 0) +
    (c.estates ?? 0) +
    (c.publicServices ?? 0)
  );
}
type Ids = [string, string, string, string, string, string, string, string];
function town(input: { courts?: boolean; archive?: boolean } = {}) {
  const root = directory();
  const manifest = createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count: 8,
    addressedWake: true,
    ...(input.courts === false ? {} : { publicPayments: true, publicOffices: true, courts: true }),
    ...(input.archive === false ? {} : { publicRegistries: true, townArchive: true }),
  });
  const r = new OpenSocietyRuntime(root, manifest, STORAGE);
  clean.push(() => r.close());
  const ids = manifest.residents.map((x) => x.id) as Ids;
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `ca${++n}` });
    r.finishTurn(actor, { summary: 'Engineering test only' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown>;
  };
  const refused = (actor: string, name: string, args: Record<string, unknown>) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name} should be refused`).toBe(false);
    return v.error;
  };
  const gov = () => r.state.world.publicGovernance!.authority;
  const courts = () => r.state.world.publicCourts!;
  const rev = (id: string) => gov().proposals[id]!.revision;
  const enact = (id: string, action: Record<string, unknown>) => {
    ok(ids[7], 'governance.propose', {
      id,
      text: '由全体居民直接决定。',
      action,
      closesAt: r.state.world.clock.now + gov().procedure.minimumVotingMs,
      expectedProcedureRevision: gov().procedureRevision,
    });
    for (const voter of ids.slice(3, 3 + gov().procedure.minimumYes))
      ok(voter, 'governance.vote', { id, expectedRevision: rev(id), choice: 'yes' });
    expect(r.advanceTime(gov().procedure.minimumVotingMs, `close-${id}`).ok).toBe(true);
    ok(ids[6], 'governance.close', { id, expectedRevision: rev(id) });
    return ok(ids[7], 'governance.execute', { id, expectedRevision: rev(id) });
  };
  const balance = (id: string) => r.state.world.agents[id]!.balance;
  /** A service order from `seller` to `buyer`, accepted and paid: `price` held in escrow. */
  let orders = 0;
  const paidOrder = (buyer: string, seller: string, price: number) => {
    const offer = `offer-${++orders}`,
      order = `order-${orders}`;
    ok(seller, 'offers.publish', {
      id: offer,
      kind: 'service',
      deliveryMode: 'remote',
      commodity: 'service',
      description: '修理一次。',
      unitPrice: price,
      maxQuantity: 1,
    });
    ok(buyer, 'orders.create', { id: order, offerId: offer, offerRevision: 1, quantity: 1 });
    ok(seller, 'orders.accept', { id: order, expectedRevision: 1 });
    ok(buyer, 'orders.pay', { id: order, expectedRevision: 2 });
    return order;
  };
  return { root, r, ids, call, ok, refused, gov, courts, enact, balance, paidOrder };
}
function expectReplayExact(t: ReturnType<typeof town>) {
  const live = stableJson(t.r.state);
  const state = digest(t.r.state);
  t.r.close();
  const copy = directory();
  cpSync(t.root, copy, { recursive: true });
  const reopened = new OpenSocietyRuntime(t.root);
  clean.push(() => reopened.close());
  expect(stableJson(reopened.state)).toBe(live);
  rmSync(join(copy, 'journal-snapshots'), { recursive: true, force: true });
  rmSync(join(copy, 'journal-index.bin'), { force: true });
  const replayed = new OpenSocietyJournal(copy);
  clean.push(() => replayed.close());
  expect(replayed.openedFromSnapshot).toBe(0);
  expect(stableJson(replayed.state)).toBe(live);
  expect(digest(replayed.state)).toBe(state);
}
function policiesOf(r: OpenSocietyRuntime) {
  return (r as unknown as { policies(): WorldCommandPolicies }).policies();
}

test('a case is filed for a fee, answered, ruled by the elected judge and executed; the archive records it; replay is exact', () => {
  const t = town();
  const { r, ids, ok, refused, courts } = t;
  const [mayor, judge, buyer, seller, other] = ids;
  // Founding: a judge seat beside the others, the mayor holds the court's terms, the town reference
  // states the terms, and the court starts with no case.
  expect(t.gov().offices!.offices.map((o) => [o.id, o.actions.includes('rule-case')])).toEqual([
    ['mayor', false],
    ['treasurer', false],
    ['bank-governor', false],
    ['judge', true],
  ]);
  expect(t.gov().offices!.offices[0]!.actions).toContain('set-courts');
  expect(courts().terms.terms).toEqual(FOUNDING_COURT_TERMS);
  const reference = buildTownReference(r.state.world, policiesOf(r)).text;
  expect(reference).toContain('COURTS [courts');
  expect(reference).toContain('filing fee of 10');
  // Each court commit only moves money: the town's total is the same after it as before.
  const conserved = <T>(f: () => T): T => {
    const before = totalMoney(r.state);
    const out = f();
    expect(totalMoney(r.state)).toBeCloseTo(before, 6);
    return out;
  };

  // With no judge yet, a case can be filed and waits.
  const order = t.paidOrder(buyer, seller, 50);
  expect(
    refused(other, 'courts.file', {
      recordKind: 'order',
      recordId: order,
      claim: '与我无关。',
      remedySought: '无',
    }),
  ).toBe('court-filer-not-a-party');
  expect(
    refused(buyer, 'courts.file', {
      recordKind: 'order',
      recordId: 'no-such-order',
      claim: 'x',
      remedySought: 'y',
    }),
  ).toBe('court-record-not-found');
  // The seller ends an opportunity waiting eight hours; a case against them is addressed to them.
  const waited = r.state.world.clock.now;
  ok(seller, 'schedule.wait', { until: waited + 8 * 3_600_000, summary: 'later' });
  expect(r.advanceTime(60_000, 'before-filing').ok).toBe(true);
  const treasury = r.state.world.treasury!;
  const buyerBefore = t.balance(buyer);
  const filed = conserved(() =>
    ok(buyer, 'courts.file', {
      recordKind: 'order',
      recordId: order,
      claim: '付了钱，卖家没有修。',
      remedySought: '退回托管的钱。',
    }),
  );
  expect(filed.caseId).toBe('case-1');
  // The fee went from the filer to the treasury, whole.
  expect(t.balance(buyer)).toBeCloseTo(buyerBefore - 10, 9);
  expect(r.state.world.treasury).toBeCloseTo(treasury + 10, 9);
  expect(
    refused(buyer, 'courts.file', {
      recordKind: 'order',
      recordId: order,
      claim: '再告一次',
      remedySought: 'y',
    }),
  ).toBe('court-case-already-open-for-record');
  // The respondent is told: pushed into their context, and woken (addressed wakes are on).
  expect(r.state.residents[seller]).toMatchObject({
    wakeReason: 'addressed-court-case:case-1',
    nextWakeAt: waited + 1_800_000,
  });
  const told = r.context(seller).publicGovernance!.courts!;
  expect(told).toMatchObject({
    yourCases: [{ id: 'case-1', role: 'respondent', otherParty: buyer, status: 'pending' }],
    awaitingYourAnswer: 1,
  });
  ok(seller, 'courts.answer', { id: 'case-1', text: '我准备好了，买家一直不在。' });
  expect(refused(seller, 'courts.answer', { id: 'case-1', text: '再说一次' })).toBe(
    'court-case-already-answered',
  );

  // The election seats a mayor and a judge at the end of day one.
  ok(mayor, 'governance.stand', { office: 'mayor', statement: '我来当镇长。' });
  ok(judge, 'governance.stand', { office: 'judge', statement: '我来当法官。' });
  for (const v of [ids[5], ids[6], ids[7]]) {
    ok(v, 'governance.elect', { office: 'mayor', candidate: mayor });
    ok(v, 'governance.elect', { office: 'judge', candidate: judge });
  }
  expect(
    refused(judge, 'courts.rule', { id: 'case-1', expectedRevision: 2, remedy: 'dismiss' }),
  ).toBe('public-office-holder-required');
  while (r.state.world.clock.now < DAY)
    expect(r.advanceTime(DAY - r.state.world.clock.now, `d1-${r.state.revision}`).ok).toBe(true);
  expect(t.gov().offices!.seats.judge!.holder?.residentId).toBe(judge);
  expect(r.context(judge).publicGovernance!.courts!.asJudge).toMatchObject({ pending: 1 });

  // The judge rules within what code can enforce, at the exact case revision.
  expect(
    refused(judge, 'courts.rule', { id: 'case-1', expectedRevision: 1, remedy: 'dismiss' }),
  ).toBe('court-case-revision-conflict');
  expect(
    refused(judge, 'courts.rule', {
      id: 'case-1',
      expectedRevision: 2,
      remedy: 'escrow',
      toClaimant: 51,
    }),
  ).toBe('court-escrow-split-above-held');
  expect(
    refused(judge, 'courts.rule', {
      id: 'case-1',
      expectedRevision: 2,
      remedy: 'payment',
      payer: 'respondent',
      amount: 201,
    }),
  ).toBe('court-payment-above-maximum');
  const buyerWaited = r.state.world.clock.now;
  ok(buyer, 'schedule.wait', { until: buyerWaited + 8 * 3_600_000, summary: 'later' });
  expect(r.advanceTime(60_000, 'before-ruling').ok).toBe(true);
  const sellerBefore = t.balance(seller);
  const buyerBeforeRuling = t.balance(buyer);
  const ruled = conserved(() =>
    ok(judge, 'courts.rule', {
      id: 'case-1',
      expectedRevision: 2,
      remedy: 'escrow',
      toClaimant: 30,
      text: '卖家没有证明交付；各担一部分。',
    }),
  );
  expect(ruled.id).toMatch(/^office-act-\d+$/);
  // Executed in the same commit: 30 back to the buyer, 20 to the seller, the order settled.
  expect(t.balance(buyer)).toBeCloseTo(buyerBeforeRuling + 30, 9);
  expect(t.balance(seller)).toBeCloseTo(sellerBefore + 20, 9);
  expect(r.state.world.residentCommerce!.orders[order]).toMatchObject({
    status: 'settled',
    escrow: 0,
    refunded: 30,
    ruledBy: 'case-1',
  });
  expect(courts().cases['case-1']).toMatchObject({
    status: 'ruled',
    ruling: { judgeId: judge, escrow: { held: 50, toClaimant: 30, toRespondent: 20 } },
  });
  // A ruling about me is pushed to both parties (and wakes them).
  expect(r.state.residents[buyer]!.wakeReason).toBe('addressed-court-ruling:case-1');
  const view = ok(other, 'courts.read', { id: 'case-1' });
  expect(view).toMatchObject({
    claim: '付了钱，卖家没有修。',
    answer: { text: '我准备好了，买家一直不在。' },
    ruling: { reasons: '卖家没有证明交付；各担一部分。', reversed: false },
  });

  // A judge cannot rule in a case they are party to.
  const own = t.paidOrder(judge, seller, 5);
  ok(judge, 'courts.file', { recordKind: 'order', recordId: own, claim: 'x', remedySought: 'y' });
  expect(
    refused(judge, 'courts.rule', { id: 'case-2', expectedRevision: 1, remedy: 'dismiss' }),
  ).toBe('court-judge-is-party');

  // An ordered payment comes from what the payer has; the rest is recorded, not owed.
  ok(seller, 'payments.request', {
    id: 'req-1',
    payers: [other],
    amountEach: 150,
    description: '帮工的钱',
  });
  ok(seller, 'courts.file', {
    recordKind: 'payment-request',
    recordId: 'req-1',
    claim: '他没付帮工的钱。',
    remedySought: '付150。',
  });
  ok(other, 'payments.transfer', { targetId: mayor, amount: t.balance(other) - 40, note: '还钱' });
  const ordered = conserved(() =>
    ok(judge, 'courts.rule', {
      id: 'case-3',
      expectedRevision: 1,
      remedy: 'payment',
      payer: 'respondent',
      amount: 150,
    }),
  );
  expect(ordered.caseId).toBe('case-3');
  expect(t.balance(other)).toBeCloseTo(0, 9);
  expect(courts().cases['case-3']!.ruling!.payment).toMatchObject({
    payerId: other,
    payeeId: seller,
    ordered: 150,
    shortfall: 110,
  });
  expect(courts().cases['case-3']!.ruling!.payment!.paid).toBeCloseTo(40, 9);

  // Reversal: residents invalidate the ruling act directly; the money stays where it went.
  const actId = courts().cases['case-1']!.ruling!.actId;
  t.enact('reverse-ruling', {
    kind: 'invalidate-decision',
    proposalId: actId,
    expectedRevision: t.gov().offices!.acts[actId]!.revision,
    reason: '裁决不公。',
  });
  expect(t.gov().offices!.acts[actId]!.status).toBe('invalidated');
  const reversal = r.journal.commits.filter((c) => c.capability === 'governance.execute').at(-1)!;
  const payload = reversal.worldEvents![0]!.payload as Record<string, unknown>;
  expect(payload.courtRuling).toBeUndefined();
  expect(JSON.stringify(payload)).not.toContain('transactionId');
  expect(r.state.world.residentCommerce!.orders[order]).toMatchObject({
    status: 'settled',
    refunded: 30,
  });
  expect(ok(other, 'courts.read', { id: 'case-1' }).ruling).toMatchObject({
    reversed: { byDecision: 'reverse-ruling' },
  });
  expect(ok(other, 'courts.cases', {})).toMatchObject({
    total: 3,
    items: [
      { id: 'case-3' },
      { id: 'case-2', status: 'pending' },
      { id: 'case-1', reversed: { byDecision: 'reverse-ruling' } },
    ],
  });
  expect(ok(other, 'courts.cases', { residentId: judge })).toMatchObject({ total: 1 });

  // Nobody can rule case-2 (its only judge is a party): it lapses at its pending limit, escrow intact.
  const lapsesAt = courts().cases['case-2']!.lapsesAt;
  while (r.state.world.clock.now < lapsesAt)
    expect(
      r.advanceTime(Math.min(DAY, lapsesAt - r.state.world.clock.now), `l-${r.state.revision}`).ok,
    ).toBe(true);
  expect(courts().cases['case-2']).toMatchObject({ status: 'lapsed', closedAt: lapsesAt });
  expect(r.state.world.residentCommerce!.orders[own]).toMatchObject({ status: 'paid', escrow: 5 });
  expect(r.journal.commits.filter((c) => c.capability === 'system.courts')).toHaveLength(1);

  // Every resident's attributed inflow minus outflow equals their balance change.
  const metrics = createSocietyMetrics(r.manifest);
  for (const commit of r.journal.commits) metrics.add(commit);
  const result = metrics.result();
  expect(result.coverage.balancesReconciled).toBe(true);
  for (const capability of ['courts.file', 'courts.rule', 'system.courts'])
    expect(result.coverage.unattributedMoney).not.toHaveProperty(capability);
  expect(result.drivers.byType.authorised.PublicCourtsSettled).toBe(1);
  expect(result.drivers.byType.resident.ResidentCourtCommitted).toBeGreaterThan(0);

  // The archive: one line per public fact, newest first, by kind and by person.
  const history = ok(other, 'history.list', { limit: 30 }) as {
    items: { kind: string; fact: string; record: { id: string } }[];
    total: number;
  };
  const kinds = history.items.map((i) => i.kind);
  expect(kinds).toEqual(expect.arrayContaining(['election', 'ruling', 'decision', 'reversal']));
  expect(
    history.items.find((i) => i.kind === 'ruling' && i.record.id === 'case-1')!.fact,
  ).toContain(`escrow 30 to ${buyer}, 20 to ${seller}`);
  const rulings = ok(other, 'history.list', { kind: 'ruling' }) as {
    items: { record: { id: string } }[];
  };
  expect(rulings.items.map((i) => i.record.id)).toEqual(['case-3', 'case-1']);
  const mine = ok(judge, 'history.list', { residentId: judge, kind: 'election' }) as {
    total: number;
  };
  expect(mine.total).toBe(1);
  expectReplayExact(t);
});

test('the mayor and a direct proposal set the court terms within bounds; a full docket refuses; the signpost counts history', () => {
  const t = town();
  const { r, ids, ok, refused, courts } = t;
  const [mayor, , buyer, seller, other] = ids;
  ok(mayor, 'governance.stand', { office: 'mayor', statement: '我来当镇长。' });
  for (const v of [ids[5], ids[6], ids[7]])
    ok(v, 'governance.elect', { office: 'mayor', candidate: mayor });
  while (r.state.world.clock.now < DAY)
    expect(r.advanceTime(DAY - r.state.world.clock.now, `d1-${r.state.revision}`).ok).toBe(true);
  const signpost = () =>
    (
      r.context(other).signposts as { places: { place: string; newSinceYourLastLook: number }[] }
    ).places.find((p) => p.place === 'history')!;
  expect(signpost().newSinceYourLastLook).toBeGreaterThan(0);
  ok(other, 'history.list', {});
  expect(signpost().newSinceYourLastLook).toBe(0);

  const terms = (patch: Partial<typeof FOUNDING_COURT_TERMS>) => ({
    ...FOUNDING_COURT_TERMS,
    ...patch,
  });
  const act = (action: unknown) => t.call(mayor, 'governance.act', { office: 'mayor', action });
  const outOfBounds = act({
    kind: 'set-courts',
    expectedRevision: 1,
    terms: terms({ filingFee: 501 }),
  });
  expect(outOfBounds.error).toBe('public-action-outside-grant-or-invalid');
  const set = act({
    kind: 'set-courts',
    expectedRevision: 1,
    terms: terms({ docketCapacity: 1, filingFee: 2 }),
  });
  expect(set.ok, set.error).toBe(true);
  expect(courts().terms).toMatchObject({ revision: 2, terms: { docketCapacity: 1, filingFee: 2 } });
  expect(signpost().newSinceYourLastLook).toBe(1);
  const a = t.paidOrder(buyer, seller, 10);
  const b = t.paidOrder(buyer, seller, 10);
  ok(buyer, 'courts.file', { recordKind: 'order', recordId: a, claim: 'x', remedySought: 'y' });
  expect(courts().cases['case-1']!.fee).toBe(2);
  expect(
    refused(buyer, 'courts.file', {
      recordKind: 'order',
      recordId: b,
      claim: 'x',
      remedySought: 'y',
    }),
  ).toBe('court-docket-full');
  // Residents reverse the mayor's act directly: the founding terms return.
  const actId = Object.keys(t.gov().offices!.acts).at(-1)!;
  t.enact('undo-terms', {
    kind: 'invalidate-decision',
    proposalId: actId,
    expectedRevision: 1,
    reason: '太紧。',
  });
  expect(courts().terms).toMatchObject({ revision: 3, terms: FOUNDING_COURT_TERMS });
  // And set them by a direct proposal.
  t.enact('court-terms', {
    kind: 'set-courts',
    expectedRevision: 3,
    terms: terms({ maxOrderedPayment: 1000 }),
  });
  expect(courts().terms).toMatchObject({ revision: 4, terms: { maxOrderedPayment: 1000 } });
  expect(buildTownReference(r.state.world, policiesOf(r)).text).toContain('at most 1000');
  // Enterprises founded and closed are history too, filed under their owner.
  ok(seller, 'world.found_enterprise', {
    enterpriseId: 'firm',
    name: '修理铺',
    occupationName: 'Resident Helper',
    initialCapital: 100,
    maxEmployees: 2,
  });
  ok(seller, 'world.close_enterprise', { enterpriseId: 'firm' });
  const own = ok(other, 'history.list', { residentId: seller }) as {
    items: { kind: string; record: { id: string } }[];
  };
  expect(own.items.slice(0, 2).map((i) => [i.kind, i.record.id])).toEqual([
    ['enterprise-closed', 'firm'],
    ['enterprise-founded', 'firm'],
  ]);
  expectReplayExact(t);
});

test('off: no court and no archive; nothing of them in state, context or reference', () => {
  const t = town({ courts: false, archive: false });
  const { r, ids, refused } = t;
  expect(r.state.world.publicCourts).toBeUndefined();
  expect(r.state.townArchive).toBeUndefined();
  expect(refused(ids[0], 'courts.cases', {})).toBe('courts-not-enabled');
  expect(refused(ids[0], 'history.list', {})).toBe('town-archive-not-enabled');
  expect(buildTownReference(r.state.world, policiesOf(r)).text).not.toContain('COURTS');
  expect(JSON.stringify(r.context(ids[0]))).not.toContain('courts');
  expect(() =>
    createTownManifest({ profile: TOWN_INTERDEPENDENT_PROFILE, count: 3, courts: true }),
  ).toThrow('courts-require-public-offices-and-commerce');
  expect(() =>
    createTownManifest({ profile: TOWN_INTERDEPENDENT_PROFILE, count: 3, townArchive: true }),
  ).toThrow('town-archive-requires-public-registries');
});
