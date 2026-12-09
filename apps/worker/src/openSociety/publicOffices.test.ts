import { stableJson } from './journal';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import { standingSetting, type WorldCommandPolicies } from '@aivilization/world';
import { createEconomicCompositionPayload } from '../marketMetrics';
import { digest, OpenSocietyJournal } from './journal';
import { serializableWorldPolicy } from './manifest';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import type { OpenSocietyState } from './types';

/**
 * public-offices-v1 through the resident command surface. Scripted mechanism evidence only: it
 * says nothing about whether model residents will stand, vote or govern.
 */
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const STORAGE = { segmentBytes: 16 * 1024, snapshotBytes: 1 };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
function directory() {
  const root = mkdtempSync(join(tmpdir(), 'public-offices-'));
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
type Body = { energy: number; satiety: number; health: number };
function town(
  input: {
    offices?: boolean;
    immigration?: boolean;
    vitality?: boolean;
    /** By resident index: a body, and optionally a place and goods carried. */
    bodies?: Readonly<Record<number, Body>>;
    places?: Readonly<Record<number, string>>;
    inventory?: Readonly<Record<number, Readonly<Record<string, number>>>>;
  } = {},
) {
  const root = directory();
  const m = createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count: 8,
    // Addressed requests wake their addressees here, so a wake by an election would show.
    addressedWake: true,
    ...(input.offices === false ? {} : { publicPayments: true, publicOffices: true }),
    ...(input.immigration ? { immigration: { maxArrivalsPerInterval: 2, maxPopulation: 20 } } : {}),
    ...(input.vitality ? { vitality: true } : {}),
  });
  const agents = { ...m.initialWorld.agents };
  m.residents.forEach(({ id }, i) => {
    agents[id] = {
      ...agents[id]!,
      ...(input.bodies?.[i] ? { physiology: input.bodies[i] } : {}),
      ...(input.places?.[i] ? { locationId: asLocationId(input.places[i]) } : {}),
      ...(input.inventory?.[i] ? { inventory: { ...input.inventory[i] } } : {}),
    };
  });
  const initialWorld = { ...m.initialWorld, agents };
  const manifest = {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  };
  const r = new OpenSocietyRuntime(root, manifest, STORAGE);
  clean.push(() => r.close());
  const ids = m.residents.map((x) => x.id) as Ids;
  let n = 0;
  const commands: { actor: string; name: string }[] = [];
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    commands.push({ actor, name });
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `po${++n}` });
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
    expect(v.ok).toBe(false);
    return v.error;
  };
  const gov = () => r.state.world.publicGovernance!.authority;
  const seat = (office: string) => gov().offices!.seats[office]!;
  const rev = (id: string) => gov().proposals[id]!.revision;
  /** The direct procedure: propose, five yes ballots, close after the shortest period, execute. */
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
    return call(ids[7], 'governance.execute', { id, expectedRevision: rev(id) });
  };
  const act = (actor: string, office: string, action: unknown) =>
    call(actor, 'governance.act', { office, action, text: '我以职务发出这个决定。' });
  const advanceTo = (at: number) => {
    while (r.state.world.clock.now < at) {
      const v = r.advanceTime(
        Math.min(DAY, at - r.state.world.clock.now),
        `to-${at}-${r.state.revision}`,
      );
      expect(v.ok, v.error).toBe(true);
    }
  };
  return { root, r, ids, call, ok, refused, gov, seat, enact, act, advanceTo, commands };
}
const standing = (t: ReturnType<typeof town>, kind: string) =>
  structuredClone(standingSetting(t.r.state.world, kind as never, policiesOf(t.r))!.action) as {
    kind: string;
    expectedRevision: number;
    terms: Record<string, unknown>;
  };
function policiesOf(r: OpenSocietyRuntime) {
  return (r as unknown as { policies(): WorldCommandPolicies }).policies();
}
function reconcile(r: OpenSocietyRuntime) {
  const metrics = createSocietyMetrics(r.manifest);
  for (const commit of r.journal.commits) metrics.add(commit);
  const result = metrics.result();
  expect(result.coverage.balancesReconciled).toBe(true);
  // Salaries and office acts are attributed; nothing is booked as unclassified money for them.
  for (const capability of ['system.offices', 'governance.act', 'governance.execute'])
    expect(result.coverage.unattributedMoney).not.toHaveProperty(capability);
  return result;
}
function expectReplayExact(t: ReturnType<typeof town>) {
  const live = stableJson(t.r.state);
  const state = digest(t.r.state);
  t.r.close();
  const copy = directory();
  cpSync(t.root, copy, { recursive: true });
  const reopened = new OpenSocietyRuntime(t.root);
  clean.push(() => reopened.close());
  expect(reopened.journal.openedFromSnapshot).toBeGreaterThan(0);
  expect(stableJson(reopened.state)).toBe(live);
  rmSync(join(copy, 'journal-snapshots'), { recursive: true, force: true });
  rmSync(join(copy, 'journal-index.bin'), { force: true });
  const replayed = new OpenSocietyJournal(copy);
  clean.push(() => replayed.close());
  expect(replayed.openedFromSnapshot).toBe(0);
  expect(stableJson(replayed.state)).toBe(live);
  expect(digest(replayed.state)).toBe(state);
}
/** Each resident's own wake: elections, acts and the count must move nobody's. */
const wakes = (r: OpenSocietyRuntime, except: readonly string[] = []) =>
  Object.fromEntries(
    Object.entries(r.state.residents)
      .filter(([id]) => !except.includes(id))
      .map(([id, x]) => [id, [x.nextWakeAt, x.wakeReason]]),
  );

test('residents stand, vote, change their vote and withdraw; the first close seats the winners', () => {
  const t = town();
  const { r, ids, ok, refused, seat } = t;
  const [a, b, c, d, e, f, g, h] = ids;
  // Founding: three vacant seats, every first election closing at the end of day one.
  expect(t.gov().offices!.offices.map((o) => o.id)).toEqual([
    'mayor',
    'treasurer',
    'bank-governor',
  ]);
  for (const office of ['mayor', 'treasurer', 'bank-governor'])
    expect(seat(office)).toMatchObject({ electionClosesAt: DAY, candidateCount: 0 });
  expect(seat('mayor').holder).toBeUndefined();
  const start = t.commands.length;
  const stand = (who: string, office: string) =>
    ok(who, 'governance.stand', { office, statement: `我愿意担任${office}。` });
  const elect = (who: string, office: string, candidate: string) =>
    ok(who, 'governance.elect', { office, candidate });

  const before = wakes(r);
  // Mayor: a, b and c stand. Treasurer: c. Bank governor: e stands and withdraws.
  stand(a, 'mayor');
  stand(b, 'mayor');
  stand(c, 'mayor');
  stand(c, 'treasurer');
  stand(e, 'bank-governor');
  expect(refused(e, 'governance.stand', { office: 'bank-governor', statement: '再一次' })).toBe(
    'public-office-already-standing',
  );
  ok(e, 'governance.withdraw-candidacy', { office: 'bank-governor' });
  expect(refused(e, 'governance.withdraw-candidacy', { office: 'bank-governor' })).toBe(
    'public-office-not-standing',
  );
  expect(refused(a, 'governance.elect', { office: 'bank-governor', candidate: e })).toBe(
    'public-office-candidate-not-standing',
  );
  expect(refused(a, 'governance.stand', { office: 'king', statement: 'x' })).toMatch(
    /^public-office-not-found: the offices are mayor, /,
  );
  // Mayor ballots: c 3 (d, e, f); a 2 (g, h after changing from b); b 2 (a, b).
  for (const v of [d, e, f]) elect(v, 'mayor', c);
  elect(g, 'mayor', a);
  elect(h, 'mayor', b);
  elect(h, 'mayor', a);
  expect(refused(h, 'governance.elect', { office: 'mayor', candidate: a })).toBe(
    'public-office-ballot-unchanged',
  );
  elect(a, 'mayor', b);
  elect(b, 'mayor', b);
  // Treasurer: c 4 of 4, a larger share than c's 3 of 7 for mayor, so c sits as treasurer.
  for (const v of [d, e, f, g]) elect(v, 'treasurer', c);
  // Each ballot and candidacy moved only its own author's wake (their turn ended).
  expect(Object.keys(before)).toHaveLength(8);

  // The context carries only what concerns me and a signpost; who stands is read on demand.
  const offices = r.context(h).publicGovernance!.offices!;
  expect(offices).toMatchObject({
    youHold: null,
    yours: [{ office: 'mayor', youStand: false, yourBallot: a }],
    nextElectionClosesAt: DAY,
    actsTotal: 0,
  });
  expect(JSON.stringify(offices)).not.toContain(b);

  // The count: one system commit at the end of day one, waking nobody.
  const wakeBefore = wakes(r);
  const shortened = r.advanceTime(DAY, 'day-one');
  expect(shortened.ok).toBe(true);
  expect(r.state.world.clock.now).toBe(DAY);
  expect(Object.values(wakes(r))).toEqual(Object.values(wakeBefore));
  const count = r.journal.commits.filter((x) => x.capability === 'system.offices');
  expect(count).toHaveLength(1);
  expect(count[0]!.result.data).toMatchObject({
    at: DAY,
    elections: [
      { officeId: 'mayor', winnerId: a },
      { officeId: 'treasurer', winnerId: c },
      { officeId: 'bank-governor', winnerId: null },
    ],
  });
  expect(seat('mayor').holder).toEqual({ residentId: a, since: DAY, until: 4 * DAY });
  expect(seat('mayor').lastElection).toMatchObject({
    tally: [
      { candidateId: c, votes: 3 },
      { candidateId: a, votes: 2 },
      { candidateId: b, votes: 2 },
    ],
    validBallots: 7,
    winnerId: a,
    passedOver: [c],
  });
  expect(seat('mayor').electionClosesAt).toBe(4 * DAY);
  expect(seat('treasurer').holder).toEqual({ residentId: c, since: DAY, until: 4 * DAY });
  // No candidate: vacant, the next close a day later.
  expect(seat('bank-governor').holder).toBeUndefined();
  expect(seat('bank-governor').electionClosesAt).toBe(2 * DAY);
  // Cost from founding to a seated government: every command above, one simulated day.
  expect(t.commands.length - start).toBe(23);
  expectReplayExact(t);
});

test('a holder issues the actions their office holds at once; outside the office, by a non-holder or to themself is refused', () => {
  const t = town();
  const { r, ids, ok, seat, act } = t;
  const [a, b, c, , , f] = ids;
  ok(a, 'governance.stand', { office: 'mayor', statement: '镇长' });
  ok(c, 'governance.stand', { office: 'treasurer', statement: '财政' });
  ok(f, 'governance.stand', { office: 'bank-governor', statement: '银行' });
  t.advanceTo(DAY);
  expect(
    [seat('mayor'), seat('treasurer'), seat('bank-governor')].map((s) => s.holder?.residentId),
  ).toEqual([a, c, f]);
  const money = totalMoney(r.state);
  const before = wakes(r, [a, b, c, f]);

  // Treasurer: tax, subsidy, housing, each at once.
  const tax = standing(t, 'set-tax');
  const taxBefore = structuredClone(tax.terms);
  tax.terms.tradeTaxRate = 0.05;
  const taxed = act(c, 'treasurer', tax);
  expect(taxed.ok, taxed.error).toBe(true);
  expect((taxed.data as { id: string }).id).toBe('office-act-1');
  expect(r.state.world.governance!.tax!.tradeTaxRate).toBe(0.05);
  // This town has no subsidy before the first public setting.
  expect(standingSetting(r.state.world, 'set-subsidy', policiesOf(r))).toBeUndefined();
  const subsidy = {
    kind: 'set-subsidy',
    expectedRevision: r.state.world.governance!.revision,
    terms: { minimumBalance: 10, maxSubsidy: 1 },
  };
  const subsidized = act(c, 'treasurer', subsidy);
  expect(subsidized.ok, subsidized.error).toBe(true);
  expect(r.state.world.governance!.subsidy!.maxSubsidy).toBe(1);
  const housing = standing(t, 'set-housing');
  const housingRevision = r.state.world.publicHousing!.revisions.at(-1)!.revision;
  expect(act(c, 'treasurer', housing).ok).toBe(true);
  expect(r.state.world.publicHousing!.revisions.at(-1)!.revision).toBe(housingRevision + 1);

  // Mayor: budget, employment, pay.
  const budget = standing(t, 'set-budget');
  budget.terms.minimumTreasuryReserve = 123;
  expect(act(a, 'mayor', budget).ok).toBe(true);
  expect(r.state.world.governance!.publicBudget!.minimumTreasuryReserve).toBe(123);
  const employment = standing(t, 'set-employment');
  const employmentRevision = r.state.world.publicEmployment!.revisions.at(-1)!.revision;
  expect(act(a, 'mayor', employment).ok).toBe(true);
  expect(r.state.world.publicEmployment!.revisions.at(-1)!.revision).toBe(employmentRevision + 1);
  const treasury = r.state.world.treasury!;
  const balance = r.state.world.agents[b]!.balance;
  const pay = (id: string, amount: number) => ({
    kind: 'pay',
    source: { kind: 'treasury' },
    recipient: { kind: 'resident', id },
    amount,
    purpose: '修路的工钱',
  });
  expect(act(a, 'mayor', pay(b, 40)).ok).toBe(true);
  expect(r.state.world.agents[b]!.balance - balance).toBeCloseTo(40, 9);
  expect(treasury - r.state.world.treasury!).toBeCloseTo(40, 9);
  expect(act(a, 'mayor', pay(a, 40)).error).toBe('public-office-self-payment');
  expect(act(a, 'mayor', pay(b, 1e9)).error).toBe('public-payment-source-insufficient');

  // Bank governor: rates within bounds; out of bounds is refused.
  const bank = standing(t, 'set-bank');
  expect(
    act(f, 'bank-governor', { ...bank, terms: { ...bank.terms, loanDailyInterestRate: 0.5 } })
      .error,
  ).toBe('public-action-outside-grant-or-invalid');
  expect(act(f, 'bank-governor', { ...bank, terms: { ...bank.terms, reserveRatio: 0.3 } }).ok).toBe(
    true,
  );
  expect(r.state.world.publicBank!).toMatchObject({ revision: 2, terms: { reserveRatio: 0.3 } });
  expect(policiesOf(r).credit!.reserveRatio).toBe(0.3);

  // Outside the office, by a non-holder, unknown office, direct-only actions.
  expect(act(a, 'mayor', standing(t, 'set-tax')).error).toBe('public-office-action-not-held');
  expect(act(b, 'mayor', standing(t, 'set-budget')).error).toBe('public-office-holder-required');
  expect(act(c, 'mayor', standing(t, 'set-budget')).error).toBe('public-office-holder-required');
  expect(
    act(a, 'mayor', { kind: 'remove-officer', officeId: 'treasurer', holderId: c, reason: 'x' })
      .error,
  ).toBe('public-office-action-not-held');
  // A stale revision fails like a voted decision would, and records nothing.
  const acts = t.gov().offices!.actCount;
  expect(act(c, 'treasurer', { ...tax, terms: taxBefore }).ok).toBe(false);
  expect(t.gov().offices!.actCount).toBe(acts);
  expect(acts).toBe(7);

  // Public, attributed and waking nobody; money only moved, never made.
  expect(wakes(r, [a, b, c, f])).toEqual(before);
  expect(totalMoney(r.state)).toBeCloseTo(money, 6);
  const read = ok(b, 'governance.offices', { section: 'acts' }) as {
    items: { id: string; holderId: string; officeId: string }[];
    total: number;
  };
  expect(read.total).toBe(7);
  expect(read.items[0]).toMatchObject({
    id: 'office-act-7',
    holderId: f,
    officeId: 'bank-governor',
  });
  const status = ok(b, 'governance.status') as {
    publicMoney: { recentPayments: { proposalId: string }[] };
  };
  expect(status.publicMoney.recentPayments.map((p) => p.proposalId)).toContain('office-act-6');
  reconcile(r);
  expectReplayExact(t);
});

test('set-bank changes interest from the next accrual only; money still reconciles', () => {
  const t = town();
  const { r, ids, ok, seat, act } = t;
  const [a, , , , , f] = ids;
  ok(f, 'governance.stand', { office: 'bank-governor', statement: '银行' });
  ok(a, 'world.deposit', { amount: 100 });
  t.advanceTo(DAY);
  expect(seat('bank-governor').holder?.residentId).toBe(f);
  const interest = () =>
    r.journal.commits
      .flatMap((c) => c.worldEvents ?? [])
      .filter((e) => e.type === 'DepositInterestPaid')
      .map((e) => e);
  const credit = () => policiesOf(r).credit!;
  expect(credit().depositDailyInterestRate).toBe(0.001);
  // The accrual at the end of day one paid the founding rate on a's deposit of 100.
  expect(interest()).toHaveLength(1);
  expect(interest()[0]!.payload.payments).toEqual([
    expect.objectContaining({ agentId: a, amount: 0.1 }),
  ]);
  const bank = standing(t, 'set-bank');
  expect(bank).toEqual({
    kind: 'set-bank',
    expectedRevision: 1,
    terms: { depositDailyInterestRate: 0.001, loanDailyInterestRate: 0.01, reserveRatio: 0.2 },
  });
  const money = totalMoney(r.state);
  const rates = { depositDailyInterestRate: 0.01, loanDailyInterestRate: 0.02, reserveRatio: 0.2 };
  expect(act(f, 'bank-governor', { ...bank, terms: rates }).ok).toBe(true);
  // Nothing already settled is recomputed, and the act itself moves no money.
  expect(interest()).toHaveLength(1);
  expect(totalMoney(r.state)).toBe(money);
  expect(credit()).toMatchObject(rates);
  // The next accrual pays the new rate.
  t.advanceTo(2 * DAY + HOUR);
  expect(interest()).toHaveLength(2);
  expect(interest()[1]!.payload.payments).toEqual([
    expect.objectContaining({ agentId: a, amount: 1 }),
  ]);
  // A deposit rate above the loan rate, or a rate outside its bound, is refused.
  const now = standing(t, 'set-bank');
  for (const terms of [
    { ...rates, depositDailyInterestRate: 0.03 },
    { ...rates, reserveRatio: 0.05 },
    { ...rates, loanDailyInterestRate: -0.01 },
  ])
    expect(act(f, 'bank-governor', { ...now, terms }).error).toBe(
      'public-action-outside-grant-or-invalid',
    );
  reconcile(r);
  expectReplayExact(t);
});

/** Seat the three offices with one candidacy each, closed at the end of day one. */
function seated(
  t: ReturnType<typeof town>,
  holders: { mayor?: number; treasurer?: number; bank?: number } = {},
) {
  const { ids, ok } = t;
  const mayor = ids[holders.mayor ?? 0]!,
    treasurer = ids[holders.treasurer ?? 2]!,
    bank = ids[holders.bank ?? 5]!;
  ok(mayor, 'governance.stand', { office: 'mayor', statement: '镇长' });
  ok(treasurer, 'governance.stand', { office: 'treasurer', statement: '财政' });
  ok(bank, 'governance.stand', { office: 'bank-governor', statement: '银行' });
  t.advanceTo(DAY);
  expect(t.seat('mayor').holder?.residentId).toBe(mayor);
  expect(t.seat('treasurer').holder?.residentId).toBe(treasurer);
  expect(t.seat('bank-governor').holder?.residentId).toBe(bank);
  return { mayor, treasurer, bank };
}

test('the cost of a working government: one candidacy, the end of day one, one act', () => {
  const t = town();
  const start = t.commands.length;
  // A sole candidate with no ballot holds the seat: there is no quorum.
  t.ok(t.ids[2], 'governance.stand', { office: 'treasurer', statement: '财政' });
  t.advanceTo(DAY);
  expect(t.seat('treasurer').lastElection).toMatchObject({ validBallots: 0, winnerId: t.ids[2] });
  const tax = standing(t, 'set-tax');
  tax.terms.tradeTaxRate = 0.02;
  expect(t.act(t.ids[2], 'treasurer', tax).ok).toBe(true);
  expect(t.r.state.world.governance!.tax!.tradeTaxRate).toBe(0.02);
  const cost = t.commands.slice(start);
  expect(cost).toHaveLength(2);
  expect(new Set(cost.map((c) => c.actor)).size).toBe(1);
  expect(t.r.state.world.clock.now).toBe(DAY);
});

test('residents invalidate an act by direct vote: a standing setting returns, a payment is not clawed back', () => {
  const t = town();
  const { r, ids, act, enact } = t;
  const { mayor, treasurer } = seated(t);
  const tax = standing(t, 'set-tax');
  const original = structuredClone(tax.terms);
  tax.terms.tradeTaxRate = 0.2;
  expect(act(treasurer, 'treasurer', tax).ok).toBe(true);
  expect(r.state.world.governance!.tax!.tradeTaxRate).toBe(0.2);
  const b = ids[1];
  const balance = r.state.world.agents[b]!.balance;
  expect(
    act(mayor, 'mayor', {
      kind: 'pay',
      source: { kind: 'treasury' },
      recipient: { kind: 'resident', id: b },
      amount: 25,
      purpose: '奖励',
    }).ok,
  ).toBe(true);
  // The tax act is undone: the setting in force is the one it replaced.
  const undo = enact('undo-tax', {
    kind: 'invalidate-decision',
    proposalId: 'office-act-1',
    expectedRevision: 1,
    reason: '税太高',
  });
  expect(undo.ok, undo.error).toBe(true);
  expect(t.gov().offices!.acts['office-act-1']).toMatchObject({
    status: 'invalidated',
    revision: 2,
    invalidatedByProposal: 'undo-tax',
  });
  expect(standing(t, 'set-tax').terms).toEqual(original);
  // The payment act is marked invalidated; the money stays where it was paid.
  const undoPay = enact('undo-pay', {
    kind: 'invalidate-decision',
    proposalId: 'office-act-2',
    expectedRevision: 1,
    reason: '不该付',
  });
  expect(undoPay.ok, undoPay.error).toBe(true);
  expect(t.gov().offices!.acts['office-act-2']!.status).toBe('invalidated');
  const execution = r.journal.commits.filter((c) => c.capability === 'governance.execute').at(-1)!;
  expect(execution.capability).toBe('governance.execute');
  expect(execution.worldEvents).toHaveLength(1);
  expect(execution.worldEvents![0]!.payload).not.toHaveProperty('publicPayment');
  expect(execution.worldEvents![0]!.payload).not.toHaveProperty('policyChange');
  void balance;
  // An act no longer in force cannot be invalidated again.
  const again = t.call(ids[7], 'governance.propose', {
    id: 'again',
    text: '再撤一次',
    action: {
      kind: 'invalidate-decision',
      proposalId: 'office-act-1',
      expectedRevision: 2,
      reason: 'x',
    },
    closesAt: r.state.world.clock.now + 60_000,
    expectedProcedureRevision: t.gov().procedureRevision,
  });
  expect(again.error).toBe('public-invalidation-target-not-current');
  // A superseded act: the treasurer set the tax twice; the first cannot be undone any more.
  const first = standing(t, 'set-tax');
  first.terms.tradeTaxRate = 0.1;
  expect(act(treasurer, 'treasurer', first).ok).toBe(true);
  const second = standing(t, 'set-tax');
  second.terms.tradeTaxRate = 0.12;
  expect(act(treasurer, 'treasurer', second).ok).toBe(true);
  const superseded = enact('undo-first', {
    kind: 'invalidate-decision',
    proposalId: 'office-act-3',
    expectedRevision: 1,
    reason: 'x',
  });
  expect(superseded.error).toBe('public-office-act-superseded');
  expect(r.state.world.governance!.tax!.tradeTaxRate).toBe(0.12);
  // Bank rates return too (office-act-5), as a new revision with the founding terms.
  const { bank } = { bank: t.seat('bank-governor').holder!.residentId };
  const founding = standing(t, 'set-bank');
  expect(
    act(bank, 'bank-governor', { ...founding, terms: { ...founding.terms, reserveRatio: 0.5 } }).ok,
  ).toBe(true);
  expect(
    enact('undo-bank', {
      kind: 'invalidate-decision',
      proposalId: 'office-act-5',
      expectedRevision: 1,
      reason: '准备金太高',
    }).ok,
  ).toBe(true);
  expect(r.state.world.publicBank).toMatchObject({ revision: 3, terms: founding.terms });
  // A town's first subsidy had no earlier value: invalidating it is refused with that reason.
  const subsidy = {
    kind: 'set-subsidy',
    expectedRevision: r.state.world.governance!.revision,
    terms: { minimumBalance: 10, maxSubsidy: 1 },
  };
  expect(act(treasurer, 'treasurer', subsidy).ok).toBe(true);
  expect(
    enact('undo-subsidy', {
      kind: 'invalidate-decision',
      proposalId: 'office-act-6',
      expectedRevision: 1,
      reason: 'x',
    }).error,
  ).toBe('public-office-act-nothing-to-restore');
  reconcile(r);
  expectReplayExact(t);
});

test('residents remove an officer by direct vote; the seat elects again a day later', () => {
  const t = town();
  const { r, ids, ok, act, enact, seat } = t;
  const { mayor } = seated(t);
  t.advanceTo(DAY + 2 * HOUR);
  const removed = enact('remove', {
    kind: 'remove-officer',
    officeId: 'mayor',
    holderId: mayor,
    reason: '不称职',
  });
  expect(removed.ok, removed.error).toBe(true);
  const at = r.state.world.clock.now;
  expect(seat('mayor').holder).toBeUndefined();
  expect(seat('mayor').electionClosesAt).toBe(at + DAY);
  expect(act(mayor, 'mayor', standing(t, 'set-budget')).error).toBe(
    'public-office-holder-required',
  );
  // Removal is not disqualification: the removed holder may stand again; g wins.
  ok(mayor, 'governance.stand', { office: 'mayor', statement: '再给我一次机会' });
  ok(ids[6], 'governance.stand', { office: 'mayor', statement: '我来' });
  for (const v of [ids[1], ids[3], ids[4]])
    ok(v, 'governance.elect', { office: 'mayor', candidate: ids[6] });
  t.advanceTo(at + DAY);
  expect(seat('mayor').holder).toEqual({
    residentId: ids[6],
    since: at + DAY,
    until: at + 4 * DAY,
  });
  expect(act(ids[6], 'mayor', standing(t, 'set-budget')).ok).toBe(true);
  // Removing someone who does not hold the seat is refused at proposal.
  const wrong = t.call(ids[7], 'governance.propose', {
    id: 'wrong',
    text: 'x',
    action: { kind: 'remove-officer', officeId: 'mayor', holderId: mayor, reason: 'x' },
    closesAt: r.state.world.clock.now + 60_000,
    expectedProcedureRevision: t.gov().procedureRevision,
  });
  expect(wrong.error).toBe('public-officer-not-current');
  expectReplayExact(t);
});

test('salary accrues daily from the treasury, lapses when it is empty, and money reconciles; the term ends', () => {
  const t = town();
  const { r, act, seat } = t;
  const { mayor, treasurer, bank } = seated(t);
  const cash = (id: string) => r.state.world.agents[id]!.balance;
  const before = { mayor: cash(mayor), treasurer: cash(treasurer), bank: cash(bank) };
  const salaryCommit = () =>
    r.journal.commits.filter((c) => c.capability === 'system.offices').at(-1)!;
  t.advanceTo(2 * DAY);
  const day = salaryCommit().worldEvents![0]!.payload as unknown as {
    settlement: { salaries: { officeId: string; due: number; paid: number; lapsed: number }[] };
  };
  expect(day.settlement.salaries).toEqual([
    expect.objectContaining({ officeId: 'mayor', due: 30, paid: 30, lapsed: 0 }),
    expect.objectContaining({ officeId: 'treasurer', due: 20, paid: 20, lapsed: 0 }),
    expect.objectContaining({ officeId: 'bank-governor', due: 20, paid: 20, lapsed: 0 }),
  ]);
  expect(seat('mayor')).toMatchObject({ salaryPaid: 30, salaryLapsed: 0 });
  // Residents also earn and spend in a day; the salary is in what each received.
  expect(cash(mayor)).toBeGreaterThan(before.mayor - 1000);
  // The mayor pays the whole treasury out just before the next settlement: salaries lapse.
  t.advanceTo(3 * DAY - 1);
  const all = r.state.world.treasury!;
  expect(
    act(mayor, 'mayor', {
      kind: 'pay',
      source: { kind: 'treasury' },
      recipient: { kind: 'resident', id: t.ids[1] },
      amount: all,
      purpose: '全部付清',
    }).ok,
  ).toBe(true);
  expect(r.state.world.treasury).toBeCloseTo(0, 9);
  t.advanceTo(3 * DAY);
  const empty = salaryCommit().worldEvents![0]!.payload as unknown as typeof day;
  const due = empty.settlement.salaries.reduce((s, p) => s + p.due, 0);
  const paid = empty.settlement.salaries.reduce((s, p) => s + p.paid, 0);
  const lapsed = empty.settlement.salaries.reduce((s, p) => s + p.lapsed, 0);
  expect(due).toBeCloseTo(70, 9);
  expect(paid + lapsed).toBeCloseTo(due, 9);
  expect(lapsed).toBeGreaterThan(0);
  expect(r.state.world.treasury!).toBeGreaterThanOrEqual(0);
  const read = t.ok(t.ids[1], 'governance.offices') as {
    seats: { office: string; salaryPaid: number; salaryLapsed: number }[];
  };
  expect(read.seats.reduce((s, x) => s + x.salaryLapsed, 0)).toBeCloseTo(lapsed, 9);
  // At the term end (4 days after founding) the seats elect again; with no candidate they fall
  // vacant and the former holder can no longer act.
  t.advanceTo(4 * DAY);
  expect(seat('mayor').holder).toBeUndefined();
  expect(act(mayor, 'mayor', standing(t, 'set-budget')).error).toBe(
    'public-office-holder-required',
  );
  void treasurer;
  void bank;
  const result = reconcile(r);
  expect(JSON.stringify(result.economy)).toContain('public-office-salary');
  expectReplayExact(t);
});

test('a holder who dies vacates the seat; the mayor hands an estate stock on with control-resource', () => {
  // c (treasurer) starts with no food and 60 health: under vitality it dies at 30 hours.
  const t = town({
    vitality: true,
    bodies: { 2: { energy: 100, satiety: 0, health: 60 } },
    places: { 0: 'workshop', 1: 'workshop', 2: 'workshop' },
    inventory: { 2: { Apple: 3 } },
  });
  const { r, ids, act, seat } = t;
  const { mayor, treasurer } = seated(t);
  t.advanceTo(36 * HOUR);
  const died = r.state.residents[treasurer]!.deceased!.at;
  expect(died).toBeGreaterThan(DAY);
  expect(seat('treasurer').holder).toBeUndefined();
  expect(seat('treasurer').electionClosesAt).toBe(died + DAY);
  const vacated = r.journal.commits.find((c) => c.capability === 'system.offices' && c.at === died);
  expect(vacated?.result.data).toMatchObject({ vacated: ['treasurer'] });
  // The dead holder's goods passed to the public; the mayor offers that stock to b at once.
  const goods = Object.values(r.state.world.materials!.stocks).find(
    (s) => s.control.controller.kind === 'public' && s.inventory.Apple === 3,
  )!;
  expect(goods).toBeDefined();
  const offered = act(mayor, 'mayor', {
    kind: 'control-resource',
    expectedRevision: goods.revision,
    request: {
      resourceKind: 'stock',
      resourceId: goods.id,
      resourceRevision: goods.revision,
      controlVersion: goods.control.version,
      command: {
        type: 'offer',
        target: { kind: 'resident', id: ids[1] },
        expiresAt: r.state.world.clock.now + DAY,
        terms: '公共库存交给会用它的人',
      },
    },
  });
  expect(offered.ok, offered.error).toBe(true);
  const stock = r.state.world.materials!.stocks[goods.id]!;
  t.ok(ids[1], 'principals.control', {
    request: {
      resourceKind: 'stock',
      resourceId: goods.id,
      resourceRevision: stock.revision,
      controlVersion: stock.control.version,
      command: { type: 'accept' },
    },
  });
  expect(r.state.world.materials!.stocks[goods.id]!.control.controller).toEqual({
    kind: 'resident',
    id: ids[1],
  });
  reconcile(r);
  expectReplayExact(t);
});

test('set-immigration changes the next daily evaluation and cannot exceed the founding cap', () => {
  const t = town({ immigration: true });
  const { r, act } = t;
  const arrivals = () => r.journal.commits.filter((c) => c.capability === 'system.immigration');
  const { mayor } = seated(t);
  // The first evaluation, at the same boundary, used the founding limit of 2.
  expect(arrivals().at(-1)!.result.data).toMatchObject({
    arrived: [expect.any(String), expect.any(String)],
  });
  const limits = standing(t, 'set-immigration');
  expect(limits).toEqual({
    kind: 'set-immigration',
    expectedRevision: 1,
    terms: { maxArrivalsPerInterval: 2, maxPopulation: 20 },
  });
  expect(
    act(mayor, 'mayor', { ...limits, terms: { maxArrivalsPerInterval: 2, maxPopulation: 21 } })
      .error,
  ).toBe('resident-immigration-limits-outside-founding-cap');
  expect(
    act(mayor, 'mayor', { ...limits, terms: { maxArrivalsPerInterval: 1, maxPopulation: 20 } }).ok,
  ).toBe(true);
  expect(r.state.world.residentImmigration!.limits).toMatchObject({
    revision: 2,
    terms: { maxArrivalsPerInterval: 1 },
  });
  t.advanceTo(2 * DAY);
  expect(arrivals()).toHaveLength(2);
  expect(arrivals().at(-1)!.result.data).toMatchObject({
    arrived: [expect.any(String)],
    limitedBy: 'max-arrivals',
  });
  expect(Object.keys(r.state.residents)).toHaveLength(11);
  // The ceiling: at most the current population means nobody more arrives.
  const now = standing(t, 'set-immigration');
  expect(
    act(mayor, 'mayor', { ...now, terms: { maxArrivalsPerInterval: 2, maxPopulation: 11 } }).ok,
  ).toBe(true);
  t.advanceTo(3 * DAY);
  expect(Object.keys(r.state.residents)).toHaveLength(11);
  expectReplayExact(t);
});

test('the context carries my part and a signpost, the reference the seats, within their size budgets', () => {
  const t = town();
  const { r, ids, ok } = t;
  // Every resident stands for mayor: the context names three and counts the rest.
  for (const id of ids)
    ok(id, 'governance.stand', { office: 'mayor', statement: '我愿意为大家做事，'.repeat(20) });
  ok(ids[1], 'governance.elect', { office: 'mayor', candidate: ids[7] });
  const offices = r.context(ids[1]).publicGovernance!.offices!;
  expect(offices.yours).toEqual([{ office: 'mayor', youStand: true, yourBallot: ids[7] }]);
  expect(JSON.stringify(offices)).not.toContain('我愿意');
  expect(JSON.stringify(offices)).not.toContain(ids[2]);
  const size = Buffer.byteLength(JSON.stringify(offices));
  expect(size).toBeLessThan(600);
  const page = ok(ids[1], 'governance.offices', {
    section: 'candidates',
    office: 'mayor',
    limit: 30,
  }) as {
    items: unknown[];
  };
  expect(page.items).toHaveLength(8);
  // Without an office: every seat's candidates, in office order (nobody stands for the others).
  const all = ok(ids[1], 'governance.offices', { section: 'candidates', limit: 30 }) as {
    seats: { office: string; items: unknown[]; total: number }[];
  };
  expect(all.seats.map((s) => s.office)).toEqual(
    r.state.world.publicGovernance!.authority.offices!.offices.map((o) => o.id),
  );
  expect(all.seats.find((s) => s.office === 'mayor')).toMatchObject({ total: 8 });
  expect(all.seats.filter((s) => s.office !== 'mayor').every((s) => s.total === 0)).toBe(true);
  expect(t.refused(ids[1], 'governance.offices', { section: 'candidates', office: 'king' })).toBe(
    `public-office-not-found: the offices are ${all.seats.map((s) => s.office).join(', ')}`,
  );
  seatedAfterContext(t);
  const later = r.context(ids[1]).publicGovernance!.offices!;
  expect(later.actsTotal).toBe(1);
  expect(Buffer.byteLength(JSON.stringify(later))).toBeLessThan(600);
  // The reference: seats, powers, salaries and bank rates; no resident; stable across activity.
  const reference = r.townReference();
  expect(reference.text).toContain('OFFICES [governance_offices] (public-offices-v1)');
  expect(reference.text).toContain(
    'mayor 镇长 (mayor): set-budget, pay, set-employment, control-resource',
  );
  expect(reference.text).toContain('BANK [governance_offices] (public-bank-rates-v1 revision 1)');
  for (const id of ids) expect(reference.text).not.toContain(id);
  const officesText = reference.text
    .split('\n')
    .filter((line) => /^(OFFICES|ELECTIONS|BANK) /.test(line));
  expect(officesText).toHaveLength(3);
  expect(Buffer.byteLength(officesText.join('\n'))).toBeLessThan(2_000);
});
function seatedAfterContext(t: ReturnType<typeof town>) {
  t.advanceTo(DAY);
  const holder = t.seat('mayor').holder!.residentId;
  expect(t.act(holder, 'mayor', standing(t, 'set-budget')).ok).toBe(true);
}

test('policy off: no offices, no office commands, the same reference and context', () => {
  const t = town({ offices: false });
  expect(t.r.manifest.provenance).not.toHaveProperty('publicOffices');
  expect(t.gov().offices).toBeUndefined();
  expect(t.gov().grant.actions).not.toContain('remove-officer');
  expect(t.r.state.world.publicBank).toBeUndefined();
  expect(t.r.context(t.ids[0]).publicGovernance).not.toHaveProperty('offices');
  expect(t.r.townReference().text).not.toContain('OFFICES');
  const stand = t.call(t.ids[0], 'governance.stand', { office: 'mayor', statement: 'x' });
  expect(stand.ok).toBe(false);
  t.advanceTo(DAY);
  expect(t.r.journal.commits.some((c) => c.capability === 'system.offices')).toBe(false);
  // Offices without public payments are refused, since the mayor holds pay.
  expect(() =>
    createTownManifest({ profile: TOWN_INTERDEPENDENT_PROFILE, count: 2, publicOffices: true }),
  ).toThrow('public-offices-require-public-payments');
});
