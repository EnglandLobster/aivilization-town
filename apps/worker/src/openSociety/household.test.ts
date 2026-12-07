import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { asLocationId, asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  validateHouseholdCareTransfer,
  createWorldProjection,
  emptyResidentExitState,
  householdEstateClaims,
  planHouseholdEstateCash,
  type WorldProjection,
} from '@aivilization/world';
import { RESIDENT_SUCCESSION_POLICY, type SuccessionArrangement } from '@aivilization/society';
import { digest, type OpenSocietyJournalStorage } from './journal';
import { serializableWorldPolicy } from './manifest';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { applyOpenSocietyCommit, initialOpenSocietyState } from './state';
import { householdContext } from './household/householdContext';
import {
  careRemaining,
  nextHouseholdDueAt,
  planHouseholdSettlements,
} from './household/householdSettlement';
import {
  HOUSEHOLD_CARE_HEALTH_THRESHOLD,
  householdCareInterruptSource,
} from './household/householdSignals';
import type { InterruptDetection } from './interrupts/interruptTypes';

/**
 * household-registry-v1: mutual registration, cost shares, care and the recorded succession order.
 * Scripted mechanism evidence only (`脚本`).
 */
const HOUR = 3_600_000;
type Body = { energy: number; satiety: number; health: number };
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.reverse()) f();
  cleanup.length = 0;
});

function town(input: {
  count: number;
  household?: boolean;
  vitality?: boolean;
  bodies?: Readonly<Record<number, Body>>;
  balances?: Readonly<Record<number, number>>;
  places?: Readonly<Record<number, string>>;
  storage?: OpenSocietyJournalStorage;
  stage2?: boolean;
  interrupts?: boolean;
  job?: string;
}) {
  const root = mkdtempSync(join(tmpdir(), 'household-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({
    profile: input.stage2 ? 'town-v2' : 'town-v1',
    count: input.count,
    seed: 'household',
    initialization: 'settled',
    ...(input.household === false ? {} : { household: true }),
    ...(input.vitality ? { vitality: true } : {}),
    ...(input.interrupts ? { interrupts: true, messagePacing: true, wakeGrid: true } : {}),
    ...(input.stage2
      ? {
          publicRegistries: true,
          marketStreet: true,
          attestedReviews: true,
          cityLedgers: true,
        }
      : {}),
  });
  const ids = m.residents.map((r) => r.id);
  const agents = { ...m.initialWorld.agents };
  let adjustment = 0;
  ids.forEach((id, i) => {
    const previous = agents[id]!;
    const balance = input.balances?.[i];
    if (balance !== undefined) adjustment += balance - previous.balance;
    agents[id] = {
      ...previous,
      physiology: input.bodies?.[i] ?? { energy: 100, satiety: 100, health: 100 },
      locationId: asLocationId(input.places?.[i] ?? 'market'),
      ...(input.job !== undefined && i === 0 ? { job: input.job } : {}),
      ...(balance === undefined ? {} : { balance }),
    };
  });
  const initialWorld = {
    ...m.initialWorld,
    agents,
    moneySupply: m.initialWorld.moneySupply + adjustment,
  };
  const manifest = {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  };
  let r = new OpenSocietyRuntime(root, manifest, input.storage);
  cleanup.push(() => r.close());
  let n = 0;
  const t = {
    root,
    ids,
    manifest,
    get r() {
      return r;
    },
    get w() {
      return r.state.world;
    },
    call(actor: string, name: string, args: Record<string, unknown>) {
      r.beginTurn(actor);
      const v = r.invoke(actor, { name, arguments: args, requestId: `h-${++n}` });
      r.finishTurn(actor, { summary: 'scripted' });
      return v;
    },
    ok(actor: string, name: string, args: Record<string, unknown>) {
      const v = t.call(actor, name, args);
      expect(v.ok, `${name}: ${v.error}`).toBe(true);
      return v;
    },
    refused(actor: string, name: string, args: Record<string, unknown>) {
      const v = t.call(actor, name, args);
      expect(v.ok).toBe(false);
      return v.error;
    },
    advance(ms: number) {
      const v = r.advanceTime(ms, `t-${++n}`);
      expect(v.ok, v.error).toBe(true);
      return v;
    },
    reopen() {
      r.close();
      r = new OpenSocietyRuntime(root, undefined, input.storage);
      cleanup.push(() => r.close());
      return r;
    },
  };
  return t;
}
type Town = ReturnType<typeof town>;

function register(t: Town, a: string, b: string, kind: 'partner' | 'kin' = 'partner') {
  const proposed = t.ok(a, 'household.propose', { kind, counterpartId: b }).data as {
    proposal: { id: string };
  };
  t.ok(b, 'household.accept', {
    proposalId: proposed.proposal.id,
    expectedRevision: 1,
  });
}

function signAgreement(t: Town, a: string, b: string, args: Record<string, unknown>): string {
  const proposed = t.ok(a, 'household.agree', args).data as { agreement: { id: string } };
  t.ok(b, 'household.sign', { agreementId: proposed.agreement.id, expectedRevision: 1 });
  return proposed.agreement.id;
}

function estateOf(t: Town, residentId: string) {
  for (const commit of t.r.journal.commits)
    for (const event of commit.worldEvents ?? [])
      if (event.type === 'ResidentEstateSettled' && event.payload.residentId === residentId)
        return { commit, payload: event.payload };
  throw Error(`no estate settlement for ${residentId}`);
}

function expectReplayEqualsLive(t: Town) {
  let state = initialOpenSocietyState(t.r.manifest);
  for (const commit of t.r.journal.commits) state = applyOpenSocietyCommit(state, commit);
  expect(digest(state)).toBe(digest(t.r.state));
}

test('a unilateral proposal changes nothing; the counterpart must accept the exact revision; maxPartners refuses and a unilateral end stops dependent agreements', () => {
  const t = town({ count: 3 });
  const [a, b, c] = t.ids as [string, string, string];

  const proposed = t.ok(a, 'household.propose', { kind: 'partner', counterpartId: b }).data as {
    proposal: { id: string };
  };
  // Proposed, not connected: no partnership exists and the relation read still shows none.
  expect(t.r.state.households!.partnerships).toEqual({});
  expect(t.r.state.households!.proposals[proposed.proposal.id]?.status).toBe('pending');
  const relations = t.ok(c, 'household.relations', { residentId: a }).data as {
    partners: unknown[];
  };
  expect(relations.partners).toEqual([]);

  expect(
    t.refused(b, 'household.accept', {
      proposalId: proposed.proposal.id,
      expectedRevision: 2,
    }),
  ).toBe('household-proposal-revision-conflict');
  t.ok(b, 'household.accept', { proposalId: proposed.proposal.id, expectedRevision: 1 });
  expect(t.r.state.households!.partnerships).toHaveProperty(`partnership-${proposed.proposal.id}`);

  // One active partner is the agreed maximum; a second proposal is refused before anything exists.
  expect(t.refused(a, 'household.propose', { kind: 'partner', counterpartId: c })).toBe(
    'household-partner-limit',
  );

  const agreementId = signAgreement(t, a, b, {
    householdId: `partnership-${proposed.proposal.id}`,
    kind: 'cost-share',
    amount: 10,
    share: 0.5,
    dueAt: t.w.clock.now + HOUR,
  });
  t.ok(b, 'household.end', { householdId: `partnership-${proposed.proposal.id}` });
  expect(t.r.state.households!.partnerships[`partnership-${proposed.proposal.id}`]?.status).toBe(
    'ended',
  );
  expect(t.r.state.households!.agreements[agreementId]?.status).toBe('ended');
  // Ending is recorded, not re-created: no automatic link appears.
  expect(t.r.state.households!.proposals[proposed.proposal.id]?.status).toBe('accepted');
  expectReplayEqualsLive(t);
});

test('household agreement details are private to members; registered relations stay verifiable', () => {
  const t = town({ count: 3 });
  const [a, b, c] = t.ids as [string, string, string];
  register(t, a, b);
  const agreementId = signAgreement(t, a, b, {
    householdId: Object.keys(t.r.state.households!.partnerships)[0]!,
    kind: 'cost-share',
    amount: 12.5,
    share: 0.4,
    dueAt: t.w.clock.now + HOUR,
  });

  expect(t.refused(c, 'household.agreements', { agreementId })).toBe(
    'household-agreement-not-found',
  );
  const relations = t.ok(c, 'household.relations', { residentId: a }).data as {
    partners: { partnerId: string }[];
  };
  expect(relations.partners.map((p) => p.partnerId)).toEqual([b]);
  // The relation view has no amounts or terms at all.
  expect(JSON.stringify(relations)).not.toContain('amount');
  expect(JSON.stringify(relations)).not.toContain('terms');

  const own = t.ok(a, 'household.agreements', { agreementId }).data as {
    agreement: { terms: Record<string, number> };
    settledPeriods: number;
  };
  expect(own.agreement.terms.amount).toBe(12.5);

  const context = householdContext(t.r.state, a);
  expect(context).toMatchObject({ partners: [{ id: b }] });
  expect(JSON.stringify(context)).not.toMatch(/amount|terms|score|attitude/i);
  expectReplayEqualsLive(t);
});

test('a cost share charges each member directly in one commit; a short member records only their own arrears and nobody covers it', () => {
  const t = town({ count: 2, balances: { 0: 100, 1: 100 } });
  const [a, b] = t.ids as [string, string];
  register(t, a, b);
  signAgreement(t, a, b, {
    householdId: Object.keys(t.r.state.households!.partnerships)[0]!,
    kind: 'cost-share',
    amount: 10,
    share: 0.6,
    dueAt: t.w.clock.now,
  });
  t.advance(1);
  const commit = t.r.journal.commits.find((x) => x.capability === 'system.household-settlements')!;
  expect(commit).toBeDefined();
  const charges = (commit.worldEvents ?? []).filter(
    (e) => e.type === 'ResidentialUpkeepCharged' && e.payload.reason === 'household-cost-share',
  );
  expect(charges).toHaveLength(2);
  for (const charge of charges) {
    if (charge.type !== 'ResidentialUpkeepCharged') throw Error('fixture');
    expect(charge.payload.amount).toBeCloseTo(charge.payload.agentId === a ? 6 : 4, 9);
    expect(charge.payload.nextBalance).toBeCloseTo(
      charge.payload.previousBalance - charge.payload.amount,
      9,
    );
  }
  // One settlement period is idempotent: a later advance at the same written terms adds no charge.
  const before = t.r.journal.commits.length;
  t.advance(1);
  expect(
    t.r.journal.commits.slice(before).some((x) => x.capability === 'system.household-settlements'),
  ).toBe(false);
  expectReplayEqualsLive(t);
});

test('a member who cannot pay only records their own unpaid share; the other member pays exactly their own share', () => {
  const t = town({ count: 2, balances: { 0: 100, 1: 1 } });
  const [a, b] = t.ids as [string, string];
  register(t, a, b);
  signAgreement(t, a, b, {
    householdId: Object.keys(t.r.state.households!.partnerships)[0]!,
    kind: 'cost-share',
    amount: 10,
    share: 0.6,
    dueAt: t.w.clock.now,
  });
  t.advance(1);
  const commit = t.r.journal.commits.find((x) => x.capability === 'system.household-settlements')!;
  const charges = (commit.worldEvents ?? []).filter(
    (e) => e.type === 'ResidentialUpkeepCharged' && e.payload.reason === 'household-cost-share',
  );
  const mine = charges.find(
    (e) => e.type === 'ResidentialUpkeepCharged' && e.payload.agentId === a,
  );
  const theirs = charges.find(
    (e) => e.type === 'ResidentialUpkeepCharged' && e.payload.agentId === b,
  );
  if (mine?.type !== 'ResidentialUpkeepCharged' || theirs?.type !== 'ResidentialUpkeepCharged')
    throw Error('fixture');
  expect(mine.payload.amount).toBeCloseTo(6, 9);
  expect(theirs.payload.amount).toBeLessThanOrEqual(1);
  expect(theirs.payload.unpaidAmount).toBeGreaterThan(2.9);
  // Nobody else paid the short share: the solvent member's charge never grew beyond their 6.
  expect(mine.payload.amount).toBeLessThan(6.000001);
  const updated = (commit.worldEvents ?? []).find(
    (e) => e.type === 'ResidentialUpkeepArrearsUpdated' && e.payload.agentId === b,
  );
  if (updated?.type !== 'ResidentialUpkeepArrearsUpdated') throw Error('fixture');
  expect(updated.payload.nextArrears - updated.payload.previousArrears).toBeGreaterThan(2.9);
  expectReplayEqualsLive(t);
});

test('ending a relationship settles a period that had already fallen due, then stops future periods', () => {
  const t = town({ count: 2, balances: { 0: 100, 1: 100 } });
  const [a, b] = t.ids as [string, string];
  register(t, a, b);
  const householdId = Object.keys(t.r.state.households!.partnerships)[0]!;
  const agreementId = signAgreement(t, a, b, {
    householdId,
    kind: 'cost-share',
    amount: 10,
    share: 0.5,
    dueAt: t.w.clock.now,
  });
  const moneyBefore = t.w.moneySupply;
  const result = t.ok(a, 'household.end', { householdId }).data as { settledPeriods: number };
  expect(result.settledPeriods).toBe(1);
  const endCommit = t.r.journal.commits.find((x) => x.capability === 'household.end')!;
  const charges = (endCommit.worldEvents ?? []).filter(
    (e) => e.type === 'ResidentialUpkeepCharged' && e.payload.reason === 'household-cost-share',
  );
  expect(charges).toHaveLength(2);
  expect(t.w.moneySupply).toBeCloseTo(moneyBefore - 10, 9);
  expect(t.r.state.households!.agreements[agreementId]?.status).toBe('ended');
  // The settled period is not charged again by the next advance.
  const before = t.r.journal.commits.length;
  t.advance(1);
  expect(
    t.r.journal.commits.slice(before).some((x) => x.capability === 'system.household-settlements'),
  ).toBe(false);
  expectReplayEqualsLive(t);
});

test('the care signal states only that a registered family member is ill, never a diagnosis or a value', () => {
  const t = town({
    count: 2,
    bodies: { 1: { energy: 100, satiety: 100, health: HOUSEHOLD_CARE_HEALTH_THRESHOLD - 1 } },
  });
  const [a, b] = t.ids as [string, string];
  register(t, a, b, 'kin');
  const state = t.r.state;
  const detection: InterruptDetection = {
    state,
    effects: {},
    after: state,
    actorId: 'system',
    at: state.world.clock.now,
    policy: t.r.manifest.policy,
    clock: { dayLengthMs: 86_400_000 },
  };
  const signals = householdCareInterruptSource.detect(detection);
  expect(signals).toHaveLength(1);
  expect(signals[0]!.residentId).toBe(a);
  expect(signals[0]!.signal.summary).toMatch(/family member is ill/i);
  expect(signals[0]!.signal.summary).not.toMatch(/health|energy|satiety|diagnosis/i);
  expect(signals[0]!.signal.summary).not.toMatch(/\d/);
  expect(signals[0]!.signal.key).not.toContain(String(HOUSEHOLD_CARE_HEALTH_THRESHOLD - 1));
});

test('a cached advance retry drains a due settlement left in the crash gap exactly once', () => {
  const t = town({ count: 2, balances: { 0: 100, 1: 100 } });
  const [a, b] = t.ids as [string, string];
  register(t, a, b);
  signAgreement(t, a, b, {
    householdId: Object.keys(t.r.state.households!.partnerships)[0]!,
    kind: 'cost-share',
    amount: 10,
    share: 0.5,
    dueAt: t.w.clock.now,
  });
  // A prior advance commit exists but its separate household settlement did not (crash gap).
  t.r.journal.commit({
    actorId: 'system',
    requestId: 'cached-gap',
    fingerprint: digest({ deltaMs: 1 }),
    capability: 'system.advance-time',
    effects: {},
    result: { ok: true, revision: t.r.state.revision + 1, simulationTime: t.w.clock.now },
  });
  const before = Object.keys(t.r.state.households!.settlements ?? {}).length;
  const retried = t.r.advanceTime(1, 'cached-gap');
  expect(retried.ok).toBe(true);
  expect(Object.keys(t.r.state.households!.settlements ?? {})).toHaveLength(before + 1);
  // A second retry is a no-op: the settled period is not charged twice.
  t.r.advanceTime(1, 'cached-gap');
  expect(Object.keys(t.r.state.households!.settlements ?? {})).toHaveLength(before + 1);
});

test('a first will after an unrelated death can activate cash and expose full terms', () => {
  const t = town({
    count: 4,
    vitality: true,
    balances: { 0: 100, 1: 0, 2: 0, 3: 0 },
    bodies: { 2: { energy: 100, satiety: 100, health: 0 } },
  });
  const [owner, beneficiary, unrelated, executor] = t.ids as [string, string, string, string];
  t.advance(1);
  expect(t.w.agents[unrelated]).toBeUndefined();
  const now = t.w.clock.now;
  t.ok(owner, 'household.will', {
    command: {
      type: 'create',
      terms: {
        id: 'will-after-death',
        ownerId: owner,
        executorId: executor,
        beneficiaryId: beneficiary,
        text: 'cash first after a death',
        acceptBy: now + HOUR,
        expiresAt: now + 24 * HOUR,
        executionWindowMs: HOUR,
        bindings: [
          {
            kind: 'personal-cash',
            id: owner,
            entitlementVersion: 1,
            duty: 'cash-settlement',
            maximumAmountMicros: 3_000_000,
          },
        ],
      },
    },
  });
  let view = t.ok(beneficiary, 'household.will', {}).data as {
    arrangements: {
      id: string;
      revision: number;
      termsRevision: number;
      text: string;
      acceptBy: number;
      expiresAt: number;
    }[];
  };
  expect(view.arrangements[0]).toMatchObject({
    id: 'will-after-death',
    text: 'cash first after a death',
    acceptBy: now + HOUR,
    expiresAt: now + 24 * HOUR,
  });
  t.ok(executor, 'household.will', {
    command: {
      type: 'respond',
      id: 'will-after-death',
      expectedRevision: view.arrangements[0]!.revision,
      termsRevision: view.arrangements[0]!.termsRevision,
      role: 'executor',
      accept: true,
    },
  });
  view = t.ok(beneficiary, 'household.will', {}).data as typeof view;
  t.ok(beneficiary, 'household.will', {
    command: {
      type: 'respond',
      id: 'will-after-death',
      expectedRevision: view.arrangements[0]!.revision,
      termsRevision: view.arrangements[0]!.termsRevision,
      role: 'beneficiary',
      accept: true,
    },
  });
  (t.w.agents[owner]!.physiology as { health: number }).health = 0;
  t.advance(1);
  const estate = t.r.journal.commits
    .flatMap((commit) => commit.worldEvents ?? [])
    .find((event) => event.type === 'ResidentEstateSettled' && event.payload.residentId === owner)!;
  const cash = (
    estate.payload as unknown as {
      cash: readonly { to: { id?: string }; amount: number; reason: string }[];
    }
  ).cash;
  expect(
    cash.find((line) => line.to.id === beneficiary && line.reason === 'household-succession')
      ?.amount,
  ).toBe(3);
});

test('a household-only town still commits care recovery with the meal', () => {
  const t = town({
    count: 2,
    bodies: { 0: { energy: 100, satiety: 13, health: 100 } },
  });
  const [a, b] = t.ids as [string, string];
  register(t, a, b, 'kin');
  t.advance(1);
  expect(t.r.state.households!.careEpisodes![a]).toMatchObject({ sequence: 1, active: true });
  t.ok(a, 'world.eat', { commodityName: 'Apple', quantity: 2 });
  t.reopen();
  expect(t.r.state.households!.careEpisodes![a]!.active).toBe(false);
  for (let i = 0; i < 72; i += 1) t.advance(HOUR);
  expect(t.r.state.households!.careEpisodes![a]).toMatchObject({ sequence: 2, active: true });
});

test('a recovery is durable in the meal commit and survives an immediate reopen', () => {
  const t = town({
    count: 2,
    interrupts: true,
    bodies: { 0: { energy: 100, satiety: 13, health: 100 } },
  });
  const [a, b] = t.ids as [string, string];
  register(t, a, b, 'kin');
  t.advance(1);
  expect(t.r.state.households!.careEpisodes![a]).toMatchObject({ sequence: 1, active: true });
  t.ok(a, 'world.eat', { commodityName: 'Apple', quantity: 2 });
  t.reopen();
  expect(t.r.state.households!.careEpisodes![a]!.active).toBe(false);
  for (let i = 0; i < 72; i += 1) t.advance(HOUR);
  expect(t.r.state.households!.careEpisodes![a]).toMatchObject({ sequence: 2, active: true });
});

test('a recovery and second distress in the same instant advances the care episode', () => {
  const t = town({
    count: 2,
    interrupts: true,
    job: 'Cleaner',
    bodies: { 0: { energy: 100, satiety: 13, health: 100 } },
  });
  const [a, b] = t.ids as [string, string];
  register(t, a, b, 'kin');
  t.advance(1);
  expect(t.r.state.households!.careEpisodes![a]).toMatchObject({ sequence: 1, active: true });
  const firstKey = t.r.state.residents[b]!.attention!.pending.find(
    (signal) => signal.type === 'household-care',
  )!.key;
  t.ok(a, 'world.eat', { commodityName: 'Apple', quantity: 2 });
  expect(t.r.state.households!.careEpisodes![a]!.active).toBe(false);
  (t.w.agents[a]!.physiology as { satiety: number }).satiety = 10;
  t.ok(a, 'world.sleep', { durationSeconds: 60 });
  expect(t.r.state.households!.careEpisodes![a]).toMatchObject({ sequence: 2, active: true });
  const keys = t.r.state.residents[b]!.attention!.pending.filter(
    (signal) => signal.type === 'household-care',
  ).map((signal) => signal.key);
  expect(keys).toContain(firstKey);
  expect(keys.some((key) => key !== firstKey)).toBe(true);
});

test('a periodic care agreement credits the beneficiary once per period without destroying money', () => {
  const t = town({ count: 2, balances: { 0: 100, 1: 100 } });
  const [a, b] = t.ids as [string, string];
  register(t, a, b, 'kin');
  const householdId = Object.keys(t.r.state.households!.kin)[0]!;
  signAgreement(t, a, b, {
    householdId,
    kind: 'payment-limit',
    amount: 10,
    cap: 30,
    dueAt: t.w.clock.now,
    intervalMs: 60_000,
  });
  const supply = t.w.moneySupply;
  while (t.w.clock.now < 180_000) t.advance(180_000 - t.w.clock.now);
  expect(t.w.agents[a]!.balance).toBe(70);
  expect(t.w.agents[b]!.balance).toBe(130);
  expect(t.w.moneySupply).toBe(supply);
  expect(Object.keys(t.r.state.households!.carePayments ?? {})).toHaveLength(3);
  expectReplayEqualsLive(t);
});

test('a care amount that cannot be represented in the beneficiary wallet is refused', () => {
  const t = town({ count: 2, balances: { 0: 100, 1: 1_000_000_000_000 } });
  const [a, b] = t.ids as [string, string];
  register(t, a, b, 'kin');
  expect(t.refused(a, 'household.care', { patientId: b, amount: 0.000001 })).toBe(
    'household-care-unrepresentable-amount',
  );
  expect(t.w.agents[a]!.balance).toBe(100);
  expect(t.w.agents[b]!.balance).toBe(1_000_000_000_000);
});

test('an exact 0.3 cap pays 0.2 then exactly 0.1 without stranding a micro', () => {
  const t = town({ count: 2, balances: { 0: 100, 1: 0 } });
  const [a, b] = t.ids as [string, string];
  register(t, a, b, 'kin');
  signAgreement(t, a, b, {
    householdId: Object.keys(t.r.state.households!.kin)[0]!,
    kind: 'payment-limit',
    cap: 0.3,
  });
  t.ok(a, 'household.care', { patientId: b, amount: 0.2 });
  t.ok(a, 'household.care', { patientId: b, amount: 0.1 });
  expect(t.w.agents[a]!.balance).toBe(99.7);
  expect(t.w.agents[b]!.balance).toBeCloseTo(0.3, 12);
});

test('a forged household care transfer is rejected by the reducer', () => {
  const t = town({ count: 2, balances: { 0: 100, 1: 100 } });
  const [a, b] = t.ids as [string, string];
  const event = createEventEnvelope({
    id: 'forged-care',
    simulationId: t.manifest.simulationId,
    sequence: t.r.state.worldSequence + 1,
    occurredAt: t.w.clock.now,
    type: 'HouseholdCareTransferred' as const,
    payload: {
      payerId: a,
      beneficiaryId: b,
      amount: 10,
      payerPreviousBalance: 100,
      payerNextBalance: 100,
      beneficiaryPreviousBalance: 100,
      beneficiaryNextBalance: 1000,
      reason: 'household-care-payment' as const,
    },
  });
  expect(() => applyWorldEvent(t.w, event)).toThrow('invalid-household-care-transfer');
});

test('a cost share due at the same instant settles before the payer dies', () => {
  const t = town({
    count: 2,
    vitality: true,
    balances: { 0: 100, 1: 100 },
    bodies: { 0: { energy: 100, satiety: 100, health: 0 } },
  });
  const [a, b] = t.ids as [string, string];
  register(t, a, b);
  signAgreement(t, a, b, {
    householdId: Object.keys(t.r.state.households!.partnerships)[0]!,
    kind: 'cost-share',
    amount: 10,
    share: 0.5,
    dueAt: t.w.clock.now,
  });
  t.advance(1);
  expect(t.w.agents[a]).toBeUndefined();
  const settlements = Object.values(t.r.state.households!.settlements ?? {});
  expect(settlements).toHaveLength(1);
  expect(settlements[0]!.lines.find((line) => line.memberId === a)!.paid).toBe(5);
});

test('a historical non-micro agreement still settles deterministically instead of throwing', () => {
  const t = town({ count: 2, balances: { 0: 10, 1: 10 } });
  const [a, b] = t.ids as [string, string];
  const registry = {
    version: 'household-registry-v1' as const,
    proposals: {},
    kin: {},
    partnerships: {
      h: {
        id: 'h',
        memberIds: [a, b] as [string, string],
        since: 0,
        revision: 1,
        status: 'active' as const,
      },
    },
    agreements: {
      a1: {
        id: 'a1',
        kind: 'cost-share' as const,
        memberIds: [a, b],
        terms: {
          amount: 0.0000014,
          dueAt: t.w.clock.now,
          [`share:${a}`]: 1,
          [`share:${b}`]: 0,
        },
        signedAt: 0,
        revision: 2,
        status: 'active' as const,
        signedBy: [a, b],
        householdId: 'h',
      },
    },
  };
  const plan = planHouseholdSettlements({
    world: t.w,
    registry,
    at: t.w.clock.now,
    simulationId: t.manifest.simulationId,
    requestId: 'historical-amount',
    nextSequence: 1,
  });
  expect(
    plan.worldEvents.find((event) => event.type === 'ResidentialUpkeepCharged')!.payload.amount,
  ).toBe(0.000001);
  expect(plan.householdEvents).toHaveLength(1);
});

test('a wallet just below one unit cannot pay one unit and never goes negative', () => {
  const t = town({ count: 2, balances: { 0: 0.9999999999999999, 1: 0 } });
  const [a, b] = t.ids as [string, string];
  register(t, a, b);
  expect(t.refused(a, 'household.care', { patientId: b, amount: 1 })).toBe(
    'household-care-payment-requires-funds',
  );
  expect(t.w.agents[a]!.balance).toBe(0.9999999999999999);
});

test('the shared care validator agrees on representable and unrepresentable pairs', () => {
  expect(validateHouseholdCareTransfer(100, 100_000, 0.000001)).toMatchObject({ ok: true });
  expect(validateHouseholdCareTransfer(1e10, 1e10, 0.000001)).toMatchObject({ ok: false });
  expect(validateHouseholdCareTransfer(100, 1e12, 0.000001)).toMatchObject({ ok: false });
});

test('150k historical payments do not overflow the argument stack', () => {
  const carePayments = Object.fromEntries(
    Array.from({ length: 150_000 }, (_, i) => [
      `p${i}`,
      {
        id: `p${i}`,
        agreementId: 'big',
        payerId: 'a',
        patientId: 'b',
        amount: 0.000001,
        amountMicros: 1,
        at: 0,
        reason: 'voluntary' as const,
      },
    ]),
  );
  const registry = {
    version: 'household-registry-v1' as const,
    proposals: {},
    partnerships: {
      h: {
        id: 'h',
        memberIds: ['a', 'b'] as [string, string],
        since: 0,
        revision: 1,
        status: 'active' as const,
      },
    },
    kin: {},
    agreements: {
      big: {
        id: 'big',
        kind: 'payment-limit' as const,
        memberIds: ['a', 'b'],
        terms: { cap: 1, dueAt: 0, intervalMs: 60_000 },
        signedAt: 0,
        revision: 2,
        status: 'active' as const,
        signedBy: ['a', 'b'],
        householdId: 'h',
      },
    },
    carePayments,
  };
  expect(careRemaining(registry, registry.agreements.big)).toBe(0.85);
  expect(nextHouseholdDueAt(registry, 0)).toBe(60_000);
});

test('legacy decimal remainders use exact decimal arithmetic', () => {
  const agreement = (cap: number) => ({
    id: 'p',
    kind: 'payment-limit' as const,
    memberIds: ['a', 'b'],
    terms: { cap },
    signedAt: 0,
    revision: 2,
    status: 'active' as const,
    signedBy: ['a', 'b'],
    householdId: 'h',
  });
  const base = {
    version: 'household-registry-v1' as const,
    proposals: {},
    partnerships: {},
    kin: {},
    agreements: {},
  };
  const payment = (amount: number) => ({
    p: {
      id: 'p',
      agreementId: 'p',
      payerId: 'a',
      patientId: 'b',
      amount,
      at: 0,
      reason: 'voluntary' as const,
    },
  });
  expect(careRemaining({ ...base, carePayments: payment(0.2) }, agreement(0.3))).toBe(0.1);
  expect(careRemaining(base, agreement(0.0000049999999999999996))).toBe(0.000004);
  expect(careRemaining({ ...base, carePayments: payment(1e-25) }, agreement(0.000001))).toBe(0);
});

test('legacy caps are floored from raw spend, never rounded up', () => {
  const agreement = (cap: number) => ({
    id: 'p',
    kind: 'payment-limit' as const,
    memberIds: ['a', 'b'],
    terms: { cap },
    signedAt: 0,
    revision: 2,
    status: 'active' as const,
    signedBy: ['a', 'b'],
    householdId: 'h',
  });
  const registry = {
    version: 'household-registry-v1' as const,
    proposals: {},
    partnerships: {},
    kin: {},
    agreements: {},
  };
  expect(careRemaining(registry, agreement(0.0000006))).toBe(0);
  const paid = {
    ...registry,
    carePayments: {
      p: {
        id: 'p',
        agreementId: 'p',
        payerId: 'a',
        patientId: 'b',
        amount: 0.0000010000005,
        at: 0,
        reason: 'voluntary' as const,
      },
    },
  };
  expect(careRemaining(paid, agreement(0.000002))).toBe(0);
});

test('historical sub-micro care payments consume the cap cumulatively', () => {
  const agreement = {
    id: 'p1',
    kind: 'payment-limit' as const,
    memberIds: ['a', 'b'],
    terms: { cap: 0.000001 },
    signedAt: 0,
    revision: 2,
    status: 'active' as const,
    signedBy: ['a', 'b'],
    householdId: 'h',
  };
  const registry = {
    version: 'household-registry-v1' as const,
    proposals: {},
    partnerships: {},
    kin: {},
    agreements: {},
    carePayments: Object.fromEntries(
      [0, 1, 2].map((i) => [
        `p${i}`,
        {
          id: `p${i}`,
          agreementId: 'p1',
          payerId: 'a',
          patientId: 'b',
          amount: 0.0000004,
          at: 0,
          reason: 'voluntary' as const,
        },
      ]),
    ),
  };
  expect(careRemaining(registry, agreement)).toBe(0);
});

test('ending a long historical cost share drains every due period, not just one batch', () => {
  const t = town({ count: 2, balances: { 0: 100, 1: 100 } });
  const [a, b] = t.ids as [string, string];
  t.advance(3_000);
  const state = t.r.state as unknown as { households: Record<string, unknown> };
  state.households = {
    ...(state.households as object),
    partnerships: {
      h: { id: 'h', memberIds: [a, b], since: 0, revision: 1, status: 'active' },
    },
    agreements: {
      a1: {
        id: 'a1',
        kind: 'cost-share',
        memberIds: [a, b],
        terms: { amount: 0.000001, dueAt: 1, intervalMs: 1, [`share:${a}`]: 1, [`share:${b}`]: 0 },
        signedAt: 0,
        revision: 2,
        status: 'active',
        signedBy: [a, b],
        householdId: 'h',
      },
    },
    settledPeriods: {},
  };
  t.ok(b, 'household.end', { householdId: 'h' });
  expect(Object.keys(t.r.state.households!.settlements ?? {})).toHaveLength(3_000);
});

test('a conflicting cached advance is refused before any recovery settlement', () => {
  const t = town({ count: 2, balances: { 0: 100, 1: 100 } });
  const [a, b] = t.ids as [string, string];
  register(t, a, b);
  signAgreement(t, a, b, {
    householdId: Object.keys(t.r.state.households!.partnerships)[0]!,
    kind: 'cost-share',
    amount: 10,
    share: 0.5,
    dueAt: t.w.clock.now,
  });
  t.r.journal.commit({
    actorId: 'system',
    requestId: 'conflicting-cached',
    fingerprint: digest({ deltaMs: 1 }),
    capability: 'system.advance-time',
    effects: {},
    result: { ok: true, revision: t.r.state.revision + 1, simulationTime: t.w.clock.now },
  });
  const before = Object.keys(t.r.state.households!.settlements ?? {}).length;
  expect(t.r.advanceTime(2, 'conflicting-cached')).toMatchObject({
    ok: false,
    error: 'request-id-conflict',
  });
  expect(Object.keys(t.r.state.households!.settlements ?? {})).toHaveLength(before);
});

test('a 0/100 cost share settles for both members and survives replay', () => {
  const t = town({ count: 2, balances: { 0: 100, 1: 100 } });
  const [a, b] = t.ids as [string, string];
  register(t, a, b);
  const id = signAgreement(t, a, b, {
    householdId: Object.keys(t.r.state.households!.partnerships)[0]!,
    kind: 'cost-share',
    amount: 10,
    share: 0,
    dueAt: t.w.clock.now,
  });
  t.advance(1);
  const settlement = Object.values(t.r.state.households!.settlements ?? {}).find(
    (entry) => entry.agreementId === id,
  )!;
  expect(settlement.lines).toHaveLength(2);
  expect(settlement.lines.find((line) => line.memberId === a)).toMatchObject({
    due: 0,
    paid: 0,
    unpaid: 0,
  });
  expect(settlement.lines.find((line) => line.memberId === b)!.due).toBe(10);
  expectReplayEqualsLive(t);
});

test('a cost share preserves a sub-micro live balance instead of rounding it away', () => {
  const t = town({ count: 2, balances: { 0: 100.0000003, 1: 100 } });
  const [a, b] = t.ids as [string, string];
  register(t, a, b);
  signAgreement(t, a, b, {
    householdId: Object.keys(t.r.state.households!.partnerships)[0]!,
    kind: 'cost-share',
    amount: 1,
    share: 1,
    dueAt: t.w.clock.now,
  });
  t.advance(1);
  expect(t.w.agents[a]!.balance).toBeCloseTo(99.0000003, 9);
  const charge = t.r.journal.commits
    .flatMap((commit) => commit.worldEvents ?? [])
    .find(
      (event) =>
        event.type === 'ResidentialUpkeepCharged' &&
        event.payload.agentId === a &&
        event.payload.reason === 'household-cost-share',
    )!;
  expect(charge.payload).toMatchObject({ previousBalance: 100.0000003, nextBalance: 99.0000003 });
});

test('sub-micro care amounts are refused rather than bypassing a one-micro cap', () => {
  const t = town({ count: 2, balances: { 0: 100, 1: 100 } });
  const [a, b] = t.ids as [string, string];
  register(t, a, b);
  signAgreement(t, a, b, {
    householdId: Object.keys(t.r.state.households!.partnerships)[0]!,
    kind: 'payment-limit',
    cap: 0.000001,
  });
  for (let i = 0; i < 3; i += 1)
    expect(t.refused(a, 'household.care', { patientId: b, amount: 0.0000004 })).toBe(
      'household-care-amount-not-micros',
    );
  // A representable one-micro payment consumes the entire cap.
  t.ok(a, 'household.care', { patientId: b, amount: 0.000001 });
  expect(t.refused(a, 'household.care', { patientId: b, amount: 0.000001 })).toBe(
    'household-payment-limit-exhausted',
  );
});

test('a healthy caregiver paying for another resident creates no reviewable clinic fact', () => {
  const t = town({ count: 2, stage2: true });
  const [a, b] = t.ids as [string, string];
  register(t, a, b);
  t.ok(a, 'household.care', { patientId: b, amount: 1 });
  const facts = t.ok(a, 'reviews.facts', {}).data as { items: { kind: string }[] };
  expect(facts.items.some((fact) => fact.kind === 'medical')).toBe(false);
  const charge = t.r.journal.commits
    .flatMap((commit) => commit.worldEvents ?? [])
    .find((event) => event.type === 'HouseholdCareTransferred')!;
  expect(charge.payload).toMatchObject({
    reason: 'household-care-payment',
    beneficiaryId: b,
    payerId: a,
  });
});

test('simultaneous deaths settle from one eligibility snapshot, not in loop order', () => {
  const t = town({
    count: 2,
    vitality: true,
    bodies: {
      0: { energy: 100, satiety: 100, health: 0 },
      1: { energy: 100, satiety: 100, health: 0 },
    },
  });
  const [a, b] = t.ids as [string, string];
  register(t, a, b);
  t.advance(1);
  expect(t.w.agents[a]).toBeUndefined();
  expect(t.w.agents[b]).toBeUndefined();
  const cash = t.r.journal.commits
    .flatMap((commit) => commit.worldEvents ?? [])
    .filter((event) => event.type === 'ResidentEstateSettled')
    .flatMap((event) => (event.payload as unknown as { cash: readonly { reason: string }[] }).cash);
  expect(cash.some((line) => line.reason === 'household-partner')).toBe(false);
});

test('the partner limit counts only living partners, not a dead registration', () => {
  const t = town({
    count: 3,
    vitality: true,
    bodies: { 1: { energy: 100, satiety: 100, health: 0 } },
  });
  const [a, b, c] = t.ids as [string, string, string];
  register(t, a, b);
  t.advance(1);
  expect(t.w.agents[b]).toBeUndefined();
  const proposed = t.ok(a, 'household.propose', { kind: 'partner', counterpartId: c }).data as {
    proposal: { id: string };
  };
  expect(proposed.proposal.id).toBeTruthy();
});

test('an enabled household town can create, accept and pay a personal-cash will, and replay it', () => {
  const t = town({
    count: 3,
    vitality: true,
    balances: { 0: 100, 1: 0, 2: 0 },
    bodies: { 0: { energy: 100, satiety: 100, health: 0 } },
  });
  const [owner, beneficiary, executor] = t.ids as [string, string, string];
  const now = t.w.clock.now;
  t.ok(owner, 'household.will', {
    command: {
      type: 'create',
      terms: {
        id: 'will-1',
        ownerId: owner,
        executorId: executor,
        beneficiaryId: beneficiary,
        text: 'cash first',
        acceptBy: now + HOUR,
        expiresAt: now + 24 * HOUR,
        executionWindowMs: HOUR,
        bindings: [
          {
            kind: 'personal-cash',
            id: owner,
            entitlementVersion: 1,
            duty: 'cash-settlement',
            maximumAmountMicros: 3_000_000,
          },
        ],
      },
    },
  });
  let view = t.ok(executor, 'household.will', {}).data as {
    arrangements: { id: string; revision: number; termsRevision: number }[];
  };
  expect(view.arrangements[0]?.id).toBe('will-1');
  t.ok(executor, 'household.will', {
    command: {
      type: 'respond',
      id: 'will-1',
      expectedRevision: view.arrangements[0]!.revision,
      termsRevision: view.arrangements[0]!.termsRevision,
      role: 'executor',
      accept: true,
    },
  });
  view = t.ok(beneficiary, 'household.will', {}).data as typeof view;
  t.ok(beneficiary, 'household.will', {
    command: {
      type: 'respond',
      id: 'will-1',
      expectedRevision: view.arrangements[0]!.revision,
      termsRevision: view.arrangements[0]!.termsRevision,
      role: 'beneficiary',
      accept: true,
    },
  });
  t.advance(1);
  expect(t.w.agents[owner]).toBeUndefined();
  const estate = t.r.journal.commits
    .flatMap((commit) => commit.worldEvents ?? [])
    .find((event) => event.type === 'ResidentEstateSettled' && event.payload.residentId === owner)!;
  const cash = (
    estate.payload as unknown as {
      cash: readonly { to: { id?: string }; amount: number; reason: string }[];
    }
  ).cash;
  expect(
    cash.find((line) => line.to.id === beneficiary && line.reason === 'household-succession')
      ?.amount,
  ).toBe(3);
  expectReplayEqualsLive(t);
});

test('a later independent illness episode produces a new private care key', () => {
  const t = town({ count: 2, bodies: { 1: { energy: 100, satiety: 100, health: 10 } } });
  const [a, b] = t.ids as [string, string];
  register(t, a, b, 'kin');
  const first = householdCareInterruptSource.detect({
    state: t.r.state,
    effects: {},
    after: t.r.state,
    actorId: 'system',
    at: t.r.state.world.clock.now,
    policy: t.r.manifest.policy,
    clock: { dayLengthMs: 86_400_000 },
  });
  expect(first).toHaveLength(1);
  // A second independent illness (different start instant) is not swallowed by the first key.
  const cloned = structuredClone(t.r.state);
  const after = {
    ...cloned,
    households: {
      ...cloned.households!,
      careEpisodes: { [b]: { sequence: 1, active: false } },
    },
  };
  const world = after.world as typeof after.world & {
    moodByAgent: Record<string, { illness: { id: string; startedAt: number; trigger: string } }>;
  };
  world.moodByAgent = {
    ...(world.moodByAgent ?? {}),
    [b]: {
      mood: 50,
      stress: 50,
      moodSettledAt: 0,
      recentLaborMs: 0,
      laborBuckets: [],
      illness: {
        id: 'second-illness',
        startedAt: 1,
        trigger: 'overwork',
      },
    },
  } as never;
  const second = householdCareInterruptSource.detect({
    state: after,
    effects: {},
    after,
    actorId: 'system',
    at: after.world.clock.now,
    policy: t.r.manifest.policy,
    clock: { dayLengthMs: 86_400_000 },
  });
  expect(second[0]!.signal.key).not.toBe(first[0]!.signal.key);
});

test('a signed payment limit caps care advances at its remainder and never overpays', () => {
  const t = town({ count: 2, balances: { 0: 100, 1: 10 } });
  const [a, b] = t.ids as [string, string];
  register(t, a, b, 'kin');
  const householdId = Object.keys(t.r.state.households!.kin)[0]!;
  const agreementId = signAgreement(t, a, b, {
    householdId,
    kind: 'payment-limit',
    cap: 5,
  });
  const before = t.w.agents[a]!.balance;
  const moneyBefore = t.w.moneySupply;
  const paid = t.ok(a, 'household.care', { patientId: b, amount: 8 }).data as {
    paid: number;
    remainingCap: number;
  };
  expect(paid.paid).toBe(5);
  expect(paid.remainingCap).toBe(0);
  expect(t.w.agents[a]!.balance).toBeCloseTo(before - 5, 9);
  // Household care is a domestic transfer to the beneficiary, not an external expense.
  expect(t.w.agents[b]!.balance).toBeCloseTo(15, 9);
  expect(t.w.moneySupply).toBeCloseTo(moneyBefore, 9);
  expect(t.r.state.households!.carePayments).toHaveProperty(
    Object.keys(t.r.state.households!.carePayments!)[0]!,
  );
  expect(t.refused(a, 'household.care', { patientId: b, amount: 1 })).toBe(
    'household-payment-limit-exhausted',
  );
  expect(t.r.state.households!.agreements[agreementId]?.status).toBe('active');
  expectReplayEqualsLive(t);
});

test('succession order: own instruction first with its cap, then partner, then kin in equal micros, then custody', () => {
  const available = () => true;
  const own = planHouseholdEstateCash({
    total: 10,
    order: ['succession', 'partner', 'kin-equal', 'custody'],
    ownClaims: [{ beneficiaryId: 'x', maxAmountMicros: 3_000_000 }],
    partnerIds: ['p'],
    kinIds: ['k1'],
    available,
  });
  expect(own.shares).toEqual([
    { beneficiaryId: 'x', amount: 3, step: 'succession' },
    { beneficiaryId: 'p', amount: 7, step: 'partner' },
  ]);
  expect(own.custody).toBe(0);

  const partner = planHouseholdEstateCash({
    total: 10,
    order: ['succession', 'partner', 'kin-equal', 'custody'],
    partnerIds: ['p'],
    kinIds: ['k1', 'k2'],
    available,
  });
  expect(partner.shares).toEqual([{ beneficiaryId: 'p', amount: 10, step: 'partner' }]);

  const kin = planHouseholdEstateCash({
    total: 10.000001,
    order: ['succession', 'partner', 'kin-equal', 'custody'],
    partnerIds: [],
    kinIds: ['k2', 'k1'],
    available,
  });
  expect(kin.shares).toEqual([
    { beneficiaryId: 'k1', amount: 5.000001, step: 'kin-equal' },
    { beneficiaryId: 'k2', amount: 5, step: 'kin-equal' },
  ]);
  expect(kin.shares.reduce((n, s) => n + s.amount, 0)).toBeCloseTo(10.000001, 9);

  const none = planHouseholdEstateCash({
    total: 10,
    order: ['succession', 'partner', 'kin-equal', 'custody'],
    partnerIds: [],
    kinIds: [],
    available,
  });
  expect(none.shares).toEqual([]);
  expect(none.custody).toBe(10);

  // An unavailable beneficiary consumes nothing; the next step still sees the whole remainder.
  const missing = planHouseholdEstateCash({
    total: 4,
    order: ['partner', 'kin-equal'],
    partnerIds: ['gone'],
    kinIds: ['k'],
    available: (id) => id !== 'gone',
  });
  expect(missing.shares).toEqual([{ beneficiaryId: 'k', amount: 4, step: 'kin-equal' }]);
});

test('the deceased’s own triggered cash instruction is read before partner and kin, capped by its written maximum', () => {
  const owner = 'resident-owner';
  const beneficiary = 'resident-friend';
  const binding = {
    kind: 'personal-cash' as const,
    id: owner,
    entitlementVersion: 1,
    duty: 'cash-settlement' as const,
    maximumAmountMicros: 3_000_000,
  };
  const arrangement: SuccessionArrangement = {
    id: 'arrangement-1',
    ownerId: owner,
    executorId: 'resident-executor',
    beneficiaryId: beneficiary,
    text: 'cash first',
    acceptBy: 10,
    expiresAt: 100,
    executionWindowMs: 100,
    bindings: [binding],
    revision: 2,
    termsRevision: 1,
    createdAt: 0,
    termsAt: 0,
    at: 0,
    status: 'triggered',
    ownershipAtConsent: [
      {
        kind: 'personal-cash',
        id: owner,
        sourceRevision: 1,
        entitlementVersion: 1,
        ownerId: owner,
        available: true,
      },
    ],
    consents: {},
    trigger: {
      fact: {
        eventId: 'death-owner',
        residentId: owner,
        kind: 'death',
        at: 0,
        policyVersion: 'resident-vitality-v1',
      },
      executorAvailable: true,
      beneficiaryAvailable: true,
      executeBefore: 100,
      resources: [
        {
          binding,
          fact: {
            kind: 'personal-cash',
            id: owner,
            sourceRevision: 1,
            entitlementVersion: 1,
            ownerId: owner,
            available: true,
          },
          eligible: true,
        },
      ],
    },
  };
  const base = createWorldProjection({
    moneySupply: 10,
    agents: [
      {
        agentId: asAgentId(owner),
        balance: 10,
        inventory: {},
        locationId: null,
        job: null,
        residentialTier: 1,
        educationScore: 0,
        physiology: { energy: 90, satiety: 90, health: 90 },
      },
    ],
  });
  const world: WorldProjection = {
    ...base,
    residentExits: {
      ...emptyResidentExitState(),
      arrangements: {
        policy: RESIDENT_SUCCESSION_POLICY,
        arrangements: { [arrangement.id]: arrangement },
      },
    },
  };
  const claims = householdEstateClaims(world, owner, 'death-owner');
  expect(claims).toEqual([{ beneficiaryId: beneficiary, maxAmountMicros: 3_000_000 }]);
  const plan = planHouseholdEstateCash({
    total: 10,
    order: ['succession', 'partner', 'kin-equal', 'custody'],
    ownClaims: claims,
    partnerIds: ['resident-partner'],
    kinIds: ['resident-kin'],
    available: () => true,
  });
  expect(plan.shares).toEqual([
    { beneficiaryId: beneficiary, amount: 3, step: 'succession' },
    { beneficiaryId: 'resident-partner', amount: 7, step: 'partner' },
  ]);
});

test('at death a recorded partner receives the estate cash; the town replays to the live state', () => {
  const t = town({
    count: 3,
    vitality: true,
    balances: { 0: 10.000001, 1: 1, 2: 1 },
    bodies: { 0: { energy: 100, satiety: 0, health: 0 } },
  });
  const [a, b] = t.ids as [string, string, string];
  register(t, a, b);
  t.advance(1);
  const estate = estateOf(t, a);
  const toB = estate.payload.cash.filter((m) => m.to.kind === 'resident' && m.to.id === b);
  expect(toB.reduce((n, m) => n + m.amount, 0)).toBeCloseTo(10.000001, 9);
  expect(estate.payload.cash.some((m) => m.to.kind === 'treasury' && m.reason === 'escheat')).toBe(
    false,
  );
  expectReplayEqualsLive(t);
  const liveDigest = digest(t.r.state);
  t.reopen();
  expect(digest(t.r.state)).toBe(liveDigest);
});

test('with no partner the recorded kin share equally and the micro remainder goes to the first ID', () => {
  const t = town({
    count: 3,
    vitality: true,
    balances: { 0: 10.000001, 1: 1, 2: 1 },
    bodies: { 0: { energy: 100, satiety: 0, health: 0 } },
  });
  const [a, b, c] = t.ids as [string, string, string];
  register(t, a, b, 'kin');
  register(t, a, c, 'kin');
  t.advance(1);
  const estate = estateOf(t, a);
  const paid = Object.fromEntries(
    estate.payload.cash
      .filter((m) => m.to.kind === 'resident')
      .map((m) => [(m.to as { id: string }).id, m.amount]),
  );
  const [first, second] = [b, c].sort();
  expect(paid[first!]).toBeCloseTo(5.000001, 9);
  expect(paid[second!]).toBeCloseTo(5, 9);
  expect(paid[first!]! - paid[second!]!).toBeCloseTo(0.000001, 9);
  expectReplayEqualsLive(t);
});

test('with neither partner nor kin the existing custody rule takes the estate, and no household state is written without the policy', () => {
  const t = town({
    count: 2,
    vitality: true,
    balances: { 0: 10, 1: 1 },
    bodies: { 0: { energy: 100, satiety: 0, health: 0 } },
  });
  const [a] = t.ids as [string, string];
  t.advance(1);
  const estate = estateOf(t, a);
  const custody = estate.payload.cash.filter(
    (m) => m.to.kind === 'treasury' && m.reason === 'escheat',
  );
  expect(custody.reduce((n, m) => n + m.amount, 0)).toBeCloseTo(10, 9);
  expect(t.r.state.households).toBeDefined();
  expectReplayEqualsLive(t);

  const off = town({
    count: 2,
    vitality: true,
    household: false,
    bodies: { 0: { energy: 100, satiety: 0, health: 0 } },
  });
  expect(off.r.state.households).toBeUndefined();
  expect(off.r.state.household).toBeUndefined();
  const [dead] = off.ids as [string, string];
  off.advance(1);
  const offEstate = estateOf(off, dead);
  expect(
    offEstate.payload.cash.some((m) => m.to.kind === 'treasury' && m.reason === 'escheat'),
  ).toBe(true);
  expectReplayEqualsLive(off);
});
