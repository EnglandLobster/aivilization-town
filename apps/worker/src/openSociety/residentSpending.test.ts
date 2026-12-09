import { stableJson } from './journal';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { WorldEvent } from '@aivilization/world';
import { createEconomicCompositionPayload } from '../marketMetrics';
import { digest, OpenSocietyJournal } from './journal';
import { serializableWorldPolicy } from './manifest';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import type { OpenSocietyState } from './types';

/**
 * resident-public-spending-v1 through the resident command surface. Scripted mechanism evidence
 * only: it says nothing about whether model residents will enact a budget or what they fund.
 */
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const STORAGE = { segmentBytes: 16 * 1024, snapshotBytes: 1 };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type Body = { energy: number; satiety: number; health: number };
const HUNGRY: Body = { energy: 80, satiety: 5, health: 30 };
function directory() {
  const root = mkdtempSync(join(tmpdir(), 'resident-spending-'));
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
function expectMoneyConserved(s: OpenSocietyState) {
  expect(totalMoney(s)).toBeCloseTo(s.world.moneySupply ?? Number.NaN, 6);
}
function town(
  input: {
    spending?: boolean;
    provision?: boolean;
    /** Public payments, on unless false (D1's scripted town has none). */
    payments?: boolean;
    offices?: boolean;
    bodies?: Readonly<Record<number, Body>>;
  } = {},
) {
  const root = directory();
  const m = createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count: 5,
    ...(input.spending === false ? {} : { residentSpending: true }),
    ...(input.provision ? { residentProvision: true } : {}),
    ...(input.payments === false ? {} : { publicPayments: true }),
    ...(input.offices ? { publicOffices: true } : {}),
  });
  const agents = { ...m.initialWorld.agents };
  m.residents.forEach(({ id }, i) => {
    agents[id] = {
      ...agents[id]!,
      inventory: {},
      physiology: input.bodies?.[i] ?? { energy: 100, satiety: 100, health: 100 },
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
  const ids = m.residents.map((x) => x.id);
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `rs${++n}` });
    r.finishTurn(actor, { summary: 'Engineering test only' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown>;
  };
  const gov = () => r.state.world.publicGovernance!.authority;
  const rev = (id: string) => gov().proposals[id]!.revision;
  /** The direct procedure: propose, a majority of yes ballots, close after the minimum, execute. */
  const decide = (id: string, action: Record<string, unknown>) => {
    ok(ids[4]!, 'governance.propose', {
      id,
      text: '由全体居民直接决定。',
      action,
      closesAt: r.state.world.clock.now + gov().procedure.minimumVotingMs,
      expectedProcedureRevision: gov().procedureRevision,
    });
    for (const voter of ids.slice(1, 1 + gov().procedure.minimumYes))
      ok(voter, 'governance.vote', { id, expectedRevision: rev(id), choice: 'yes' });
    expect(r.advanceTime(gov().procedure.minimumVotingMs, `close-${id}`).ok).toBe(true);
    ok(ids[3]!, 'governance.close', { id, expectedRevision: rev(id) });
    return ok(ids[4]!, 'governance.execute', { id, expectedRevision: rev(id) });
  };
  const advanceTo = (at: number) => {
    while (r.state.world.clock.now < at) {
      const v = r.advanceTime(
        Math.min(DAY, at - r.state.world.clock.now),
        `to-${at}-${r.state.revision}`,
      );
      expect(v.ok, v.error).toBe(true);
    }
  };
  const events = (type: string): WorldEvent[] =>
    r.journal.commits.flatMap((c) => (c.worldEvents ?? []).filter((e) => e.type === type));
  const spent = () =>
    events('PublicBudgetSpent').flatMap((e) =>
      e.type === 'PublicBudgetSpent'
        ? [{ service: e.payload.service, amount: e.payload.amount, at: e.payload.settledAt }]
        : [],
    );
  const policyRevision = () => r.state.world.governance?.revision ?? 0;
  return { root, r, ids, call, ok, gov, decide, advanceTo, events, spent, policyRevision };
}
function metricsOf(r: OpenSocietyRuntime) {
  const metrics = createSocietyMetrics(r.manifest);
  for (const commit of r.journal.commits) metrics.add(commit);
  const result = metrics.result();
  expect(result.coverage.balancesReconciled).toBe(true);
  expect(result.coverage.unattributedMoney).toEqual({});
  const d = result.drivers;
  expect(d.changes).toBe(Object.values(d.counts).reduce((a, b) => a + b, 0));
  return result;
}
function expectReplayExact(t: ReturnType<typeof town>) {
  const live = stableJson(t.r.state);
  const state = digest(t.r.state);
  t.r.close();
  const copy = directory();
  cpSync(t.root, copy, { recursive: true });
  rmSync(join(copy, 'journal-snapshots'), { recursive: true, force: true });
  rmSync(join(copy, 'journal-index.bin'), { force: true });
  const replayed = new OpenSocietyJournal(copy);
  clean.push(() => replayed.close());
  expect(replayed.openedFromSnapshot).toBe(0);
  expect(stableJson(replayed.state)).toBe(live);
  expect(digest(replayed.state)).toBe(state);
}
const budget = (amount: number) => ({
  cadenceMs: HOUR,
  minimumTreasuryReserve: 100,
  allocations: amount > 0 ? [{ service: 'education', amountPerCadence: amount }] : [],
});

test('policy off: the seeded hourly budget runs without any decision and counts as code', () => {
  const t = town({ spending: false });
  expect(t.r.manifest.provenance).not.toHaveProperty('residentSpending');
  expect(t.r.state.world.governance).toBeUndefined();
  t.advanceTo(2 * HOUR);
  expect(t.spent().map((s) => s.service)).toEqual([
    'education',
    'healthcare',
    'infrastructure',
    'education',
    'healthcare',
    'infrastructure',
  ]);
  const d = metricsOf(t.r).drivers;
  expect(d.byType.code).toHaveProperty('PublicBudgetSpent', 6);
  expect(d.attributedTo).toEqual({});
});

test('policy on: no public money moves until residents enact a budget; it runs from the next period, attributed, until set to nothing', () => {
  const t = town();
  const [a] = t.ids as [string];
  expect(t.r.manifest.provenance).toMatchObject({
    residentSpending: 'resident-public-spending-v1',
  });
  expect(t.r.state.world.governance?.publicBudget?.allocations).toEqual([]);
  expect(t.ok(a, 'governance.status')).toMatchObject({
    currentPolicyRevision: 0,
    enacted: { publicBudget: { allocations: [] } },
  });
  const treasury = t.r.state.world.treasury;
  t.advanceTo(2 * DAY);
  // Two days with no decision: nothing was spent; the treasury and public accounts are untouched.
  expect(t.spent()).toEqual([]);
  expect(t.r.state.world.treasury).toBe(treasury);
  expect(t.r.state.world.publicBudget).toBeUndefined();
  // Residents enact a budget by vote. It runs from the next cadence boundary, not before.
  t.decide('budget-1', { kind: 'set-budget', expectedRevision: 0, terms: budget(10) });
  const enactedAt = t.r.state.world.clock.now;
  expect(enactedAt % HOUR).not.toBe(0);
  const next = Math.ceil(enactedAt / HOUR) * HOUR;
  t.advanceTo(next - 1);
  expect(t.spent()).toEqual([]);
  t.advanceTo(next + 2 * HOUR);
  expect(t.spent()).toEqual([
    { service: 'education', amount: 10, at: next },
    { service: 'education', amount: 10, at: next + HOUR },
    { service: 'education', amount: 10, at: next + 2 * HOUR },
  ]);
  expect(t.r.state.world.treasury).toBe(treasury! - 30);
  expect(t.r.state.world.publicBudget?.serviceBalances).toEqual({ education: 30 });
  expectMoneyConserved(t.r.state);
  // The budget account is public money residents can then spend by a payment decision.
  t.decide('pay-1', {
    kind: 'pay',
    source: { kind: 'budget', service: 'education' },
    recipient: { kind: 'resident', id: a },
    amount: 25,
    purpose: '教书的报酬',
  });
  expect(t.r.state.world.publicBudget?.serviceBalances).toEqual({ education: 5 });
  // Residents set it to nothing; the next boundary spends nothing.
  t.decide('budget-off', { kind: 'set-budget', expectedRevision: 1, terms: budget(0) });
  const stopped = t.spent().length;
  t.advanceTo(t.r.state.world.clock.now + 3 * HOUR);
  expect(t.spent()).toHaveLength(stopped);
  const m = metricsOf(t.r);
  expect(m.economy.byResident[a]!.inflow).toMatchObject({ 'public-service:public-payment': 25 });
  const d = m.drivers;
  expect(d.byType.code).not.toHaveProperty('PublicBudgetSpent');
  expect(d.byType.authorised).toHaveProperty('PublicBudgetSpent', stopped);
  expect(d.attributedTo).toEqual({ PublicBudgetSpent: { 'budget-1': stopped } });
  expectMoneyConserved(t.r.state);
  expectReplayExact(t);
});

test('with offices, the mayor sets the budget by act; invalidating the act returns it to nothing', () => {
  const t = town({ offices: true });
  const mayor = t.ids[1]!;
  t.ok(mayor, 'governance.stand', { office: 'mayor', statement: '我来管预算。' });
  for (const voter of t.ids) t.ok(voter, 'governance.elect', { office: 'mayor', candidate: mayor });
  t.advanceTo(DAY);
  expect(t.gov().offices!.seats.mayor!.holder?.residentId).toBe(mayor);
  expect(t.spent()).toEqual([]);
  const acted = t.ok(mayor, 'governance.act', {
    office: 'mayor',
    action: { kind: 'set-budget', expectedRevision: t.policyRevision(), terms: budget(20) },
    text: '每小时给教育 20。',
  });
  const actId = acted.id as string;
  t.advanceTo(DAY + 2 * HOUR);
  expect(t.spent()).toEqual([
    { service: 'education', amount: 20, at: DAY + HOUR },
    { service: 'education', amount: 20, at: DAY + 2 * HOUR },
  ]);
  const act = t.gov().offices!.acts[actId]!;
  t.decide('undo', {
    kind: 'invalidate-decision',
    proposalId: actId,
    expectedRevision: act.revision,
    reason: '预算应由全体决定。',
  });
  expect(t.r.state.world.governance?.publicBudget?.allocations).toEqual([]);
  const stopped = t.spent().length;
  t.advanceTo(t.r.state.world.clock.now + 3 * HOUR);
  expect(t.spent()).toHaveLength(stopped);
  const d = metricsOf(t.r).drivers;
  expect(d.attributedTo).toEqual({ PublicBudgetSpent: { [actId]: stopped } });
  expect(d.byType.code).not.toHaveProperty('PublicBudgetSpent');
  expectMoneyConserved(t.r.state);
  expectReplayExact(t);
});

/** D1's short scripted life (residentProvision.test.ts), relief on, with this policy off and on. */
function scriptedDrivers(spending: boolean) {
  const t = town({ spending, provision: true, payments: false, bodies: { 0: HUNGRY } });
  const [a, b, c] = t.ids as [string, string, string];
  t.ok(a, 'messages.send', { recipientId: b, content: '我饿了。' });
  t.ok(b, 'cognition.update', { key: 'self', kind: 'self', statement: '我是谁', evidenceIds: [] });
  t.ok(c, 'world.move', { targetLocationId: 'workshop' });
  t.decide('relief', {
    kind: 'set-relief',
    expectedRevision: 1,
    terms: { axis: 'health', below: 50, amount: 20 },
  });
  t.advanceTo(2 * DAY);
  const m = metricsOf(t.r);
  const worldEvents = t.r.journal.commits.reduce((n, x) => n + (x.worldEvents?.length ?? 0), 0);
  expect(m.drivers.committedWorldEvents).toBe(worldEvents);
  expectMoneyConserved(t.r.state);
  return m.drivers;
}
test('drivers: every committed world event is classified, policy off and on', () => {
  const off = scriptedDrivers(false);
  const on = scriptedDrivers(true);
  expect(off.version).toBe('society-drivers-v3');
  expect(off.byType.code).toHaveProperty('PublicBudgetSpent');
  expect(on.byType.code).not.toHaveProperty('PublicBudgetSpent');
  expect(on.byType.authorised).not.toHaveProperty('PublicBudgetSpent');
  // Reclassified: land value and upkeep are physics; recruitment under public employment rules
  // is authorised; exam cycles under the seeded education rules stay code.
  for (const d of [off, on]) {
    expect(d.byType.code).not.toHaveProperty('RegionalLandValueUpdated');
    expect(d.byType.code).not.toHaveProperty('ResidentialUpkeepCharged');
    expect(d.byType.code).not.toHaveProperty('RecruitmentCycleCompleted');
    expect(d.byType.authorised).toHaveProperty('RecruitmentCycleCompleted');
    expect(d.byType.code).toHaveProperty('EducationExamCycleCompleted');
  }
  expect(on.counts.code).toBe(on.byType.code.EducationExamCycleCompleted);
  if (process.env.PRINT_DRIVERS) console.log(JSON.stringify({ off, on }, null, 1));
});
