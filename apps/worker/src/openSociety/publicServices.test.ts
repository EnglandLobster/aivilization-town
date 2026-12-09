import { stableJson } from './journal';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import type { PublicServicesTerms } from '@aivilization/society';
import type { WorldCommandPolicies, WorldEvent, WorldProjection } from '@aivilization/world';
import { createEconomicCompositionPayload } from '../marketMetrics';
import { digest, OpenSocietyJournal } from './journal';
import { serializableWorldPolicy } from './manifest';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import { buildTownReference } from './townReference';
import type { OpenSocietyState } from './types';

/**
 * public-services-v1 through the resident command surface. Scripted mechanism evidence only: it
 * says nothing about whether model residents will fund schools, set wages or use the hospital.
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
  const root = mkdtempSync(join(tmpdir(), 'public-services-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function policiesOf(r: OpenSocietyRuntime) {
  return (r as unknown as { policies(): WorldCommandPolicies }).policies();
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
    services?: boolean;
    offices?: boolean;
    treasury?: number;
    /** Opening balances of budget accounts (moved out of nothing into the supply, as a seed). */
    accounts?: Readonly<Record<string, number>>;
  } = {},
) {
  const root = directory();
  const m = createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count: 5,
    // No seeded hourly budget, so the accounts hold only what the test puts there.
    residentSpending: true,
    ...(input.services === false ? {} : { publicServices: true }),
    ...(input.offices ? { publicPayments: true, publicOffices: true } : {}),
  });
  const base = m.initialWorld;
  const work = base.publicLabor!.configuration.locationIds[0]!;
  const school = base.residentStudy!.configuration.locationIds[0]!;
  const agents = { ...base.agents };
  m.residents.forEach(({ id }, i) => {
    agents[id] = {
      ...agents[id]!,
      inventory: {},
      job: i < 2 ? 'Cleaner' : null,
      // Residents 0-1 work; 2 studies at a compulsory level; 3-4 see the doctor.
      locationId: asLocationId(i < 2 ? work : school),
      educationScore: 20,
      educationLevel: 1,
      balance: 1_000,
      physiology: { energy: 100, satiety: 100, health: i >= 3 ? 50 : 100 },
    };
  });
  const accounts = input.accounts ?? {};
  const seeded = Object.values(accounts).reduce((a, b) => a + b, 0);
  const balances = Object.values(agents).reduce((a, x) => a + x.balance, 0);
  const treasury = input.treasury ?? base.treasury ?? 0;
  const initialWorld: WorldProjection = {
    ...base,
    agents,
    treasury,
    moneySupply:
      (base.moneySupply ?? 0) -
      (base.treasury ?? 0) -
      Object.values(base.agents).reduce((a, x) => a + x.balance, 0) +
      treasury +
      balances +
      seeded,
    ...(seeded
      ? {
          publicBudget: {
            cumulativeSpendingByService: {},
            serviceBalances: { ...accounts },
            lastSettledAt: base.clock.now,
          },
        }
      : {}),
  };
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
    const v = r.invoke(actor, { name, arguments: args, requestId: `ps${++n}` });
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
  const decide = (id: string, action: Record<string, unknown>) => {
    ok(ids[4]!, 'governance.propose', {
      id,
      text: '由全体居民直接决定。',
      action,
      closesAt: r.state.world.clock.now + gov().procedure.minimumVotingMs,
      expectedProcedureRevision: gov().procedureRevision,
    });
    for (const voter of ids.slice(0, gov().procedure.minimumYes))
      ok(voter, 'governance.vote', { id, expectedRevision: rev(id), choice: 'yes' });
    expect(r.advanceTime(gov().procedure.minimumVotingMs, `close-${id}`).ok).toBe(true);
    ok(ids[3]!, 'governance.close', { id, expectedRevision: rev(id) });
    return ok(ids[4]!, 'governance.execute', { id, expectedRevision: rev(id) });
  };
  const advance = (ms: number) => {
    const target = r.state.world.clock.now + ms;
    while (r.state.world.clock.now < target) {
      const v = r.advanceTime(
        Math.min(HOUR, target - r.state.world.clock.now),
        `adv-${r.state.revision}`,
      );
      expect(v.ok, v.error).toBe(true);
    }
  };
  const events = (type: string): WorldEvent[] =>
    r.journal.commits.flatMap((c) => (c.worldEvents ?? []).filter((e) => e.type === type));
  const services = () => r.state.world.publicServices!;
  const sessionOf = (actor: string) =>
    Object.values(r.state.world.publicLabor!.process.sessions).find((s) => s.actorId === actor)!;
  return { root, r, ids, call, ok, gov, decide, advance, events, services, sessionOf };
}
function metricsOf(r: OpenSocietyRuntime) {
  const metrics = createSocietyMetrics(r.manifest);
  for (const commit of r.journal.commits) metrics.add(commit);
  const result = metrics.result();
  expect(result.coverage.balancesReconciled).toBe(true);
  expect(result.coverage.unattributedMoney).toEqual({});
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
type Terms = { wagesPerHour: Record<string, number>; care: PublicServicesTerms['care'] };
const terms = (t: ReturnType<typeof town>): Terms => structuredClone(t.services().current.terms);

test('policy off: no services state, prefunded public wages and no set-services, as before', () => {
  const t = town({ services: false });
  expect(t.r.state.world.publicServices).toBeUndefined();
  expect(t.r.state.world.publicLabor!.process.policy.version).toBe('resident-public-labor-v2');
  expect(t.r.manifest.provenance).not.toHaveProperty('publicServices');
  expect(t.r.manifest.provenance).toMatchObject({
    publicLaborFunding: 'treasury-prefunded-gross-wage',
  });
  expect(t.gov().grant.actions).not.toContain('set-services');
  expect(buildTownReference(t.r.state.world, policiesOf(t.r)).text).not.toContain(
    'PUBLIC SERVICES',
  );
});

test('budget accounts pay their services, study falls back to self-pay, wages are paid as earned and lapse when public money runs out; replay is exact', () => {
  // A small purse: the education account holds 5, healthcare 3, the treasury 40.
  const t = town({ treasury: 40, accounts: { education: 5, healthcare: 3 } });
  const [w1, w2, student, p1, p2] = t.ids as [string, string, string, string, string];
  expect(t.r.manifest.provenance).toMatchObject({
    publicServices: 'public-services-v1',
    publicLabor: 'resident-public-labor-v3',
    publicLaborFunding: 'public-funds-paid-as-earned',
  });
  // Founding terms are the town's earlier fixed values.
  expect(t.services().current).toMatchObject({
    revision: 1,
    source: { kind: 'founding' },
    terms: {
      wagesPerHour: { Cleaner: 31.25 },
      care: { feePerHour: 20, publicShare: 0, capacityPerHour: 10 },
    },
  });
  const reference = buildTownReference(t.r.state.world, policiesOf(t.r));
  expect(reference.text).toContain('PUBLIC SERVICES');
  expect(reference.revisions).toMatchObject({ services: 1 });
  expect(t.ok(t.ids[1]!, 'governance.status')).toMatchObject({
    enacted: { services: { current: { revision: 1 } } },
  });
  // Bounds are code: a wage above 500 per hour is refused.
  const high = terms(t);
  high.wagesPerHour.Cleaner = 501;
  const refused = t.call(t.ids[4]!, 'governance.propose', {
    id: 'too-high',
    text: '太高',
    action: { kind: 'set-services', expectedRevision: 1, terms: high },
    closesAt: t.r.state.world.clock.now + t.gov().procedure.minimumVotingMs,
    expectedProcedureRevision: t.gov().procedureRevision,
  });
  expect(refused.error).toBe('public-action-outside-grant-or-invalid');
  // Residents set the Cleaner wage to 36 an hour and half of care public, two admissions an hour.
  const next = terms(t);
  next.wagesPerHour.Cleaner = 36;
  next.care = { feePerHour: 20, publicShare: 0.5, capacityPerHour: 2 };
  t.decide('services-1', { kind: 'set-services', expectedRevision: 1, terms: next });
  expect(t.services().current).toMatchObject({
    revision: 2,
    source: { kind: 'public-decision', proposalId: 'services-1' },
    terms: next,
  });

  // Study at a compulsory level: tuition 20 for an hour; the education account pays its 5, the
  // treasury the rest of the public share, nothing is left to the student while it can.
  const education = t.r.state.world.residentStudy!.configuration.education;
  expect(education.compulsoryLevels).toContain(1);
  const tuition = education.levelTuitionPerHour['1']!;
  t.ok(student, 'world.study', { durationSeconds: 3600 });
  const course = Object.values(t.r.state.world.residentStudy!.process.sessions)[0]!;
  expect(course.terms.allocation).toMatchObject({
    budgetMicros: 5_000_000,
    treasuryMicros: (tuition - 5) * 1e6,
    residentMicros: 0,
  });
  expect(course.terms.fundingAuthorityId).toBe('public-services-v1:education');
  expect(t.r.context(student).action.study).toMatchObject({
    active: { tuitionSplit: { educationAccount: 5, treasury: tuition - 5, you: 0 } },
  });
  expect(t.r.state.world.publicBudget!.serviceBalances.education).toBe(0);
  const treasuryAfterStudy = 40 - (tuition - 5);
  expect(t.r.state.world.treasury).toBeCloseTo(treasuryAfterStudy, 9);

  // Care: fee 20 for an hour, half public: the healthcare account pays its 3, the treasury 7, the
  // patient 10. Two admissions this hour, the third is refused until the next hour.
  const before = t.r.state.world.agents[p1]!.balance;
  t.ok(p1, 'world.doctor', { durationSeconds: 3600 });
  const [care] = t.events('PublicCareCharged');
  expect(care?.type === 'PublicCareCharged' && care.payload.quote).toMatchObject({
    totalMicros: 20e6,
    accountMicros: 3e6,
    treasuryMicros: 7e6,
    residentMicros: 10e6,
  });
  expect(t.r.state.world.agents[p1]!.balance).toBeCloseTo(before - 10, 9);
  expect(t.r.state.world.publicBudget!.serviceBalances.healthcare).toBe(0);
  t.ok(p2, 'world.doctor', { durationSeconds: 600 });
  const full = t.call(w1, 'world.doctor', { durationSeconds: 600 });
  expect(full.error).toBe('public-care-capacity-full');

  // Two workers start long sessions; nothing is reserved, so the second is not locked out.
  const treasuryBeforeWork = t.r.state.world.treasury!;
  t.ok(w1, 'world.work', { occupationName: 'Cleaner', laborSeconds: 28_800 });
  t.ok(w2, 'world.work', { occupationName: 'Cleaner', laborSeconds: 28_800 });
  expect(t.r.state.world.treasury).toBe(treasuryBeforeWork);
  expect(t.sessionOf(w1).terms.quotedWage).toBe(36 * 8);
  // The study runs out its hour, then the wages drain the treasury until it cannot pay.
  t.advance(8 * HOUR);
  const a = t.sessionOf(w1),
    b = t.sessionOf(w2);
  for (const s of [a, b]) {
    expect(s.status).toBe('interrupted');
    expect(s.endReason).toBe('public-funds-exhausted');
    expect(s.paidMicros + s.lapsedMicros!).toBe(s.earnedMicros);
    expect(s.lapsedMicros).toBeGreaterThan(0);
    expect(s.refundedMicros).toBe(0);
  }
  expect(t.r.state.world.treasury).toBeGreaterThanOrEqual(0);
  expect(t.r.state.world.treasury).toBeLessThan(1);
  // The worker is told: an experience addressed to them, and their own record shows what lapsed.
  const told = t.r.journal.commits
    .flatMap((c) => c.experiences ?? [])
    .filter((x) => x.summary.includes('public-funds-exhausted'));
  expect(told.map((x) => x.ownerId).sort()).toEqual([w1, w2].sort());
  expect(t.ok(w1, 'world.observe', { view: 'labor', section: a.id })).toMatchObject({
    lapsed: a.lapsedMicros! / 1e6,
    paidGross: a.paidMicros / 1e6,
  });
  // Spending by account and use, wages paid and lapsed.
  const s = t.services();
  expect(s.spending.education).toEqual({ tuition: 5 });
  expect(s.spending.healthcare).toEqual({ care: 3 });
  expect(s.spending.treasury!.tuition).toBeCloseTo(tuition - 5, 9);
  expect(s.wages.paid).toBeCloseTo((a.paidMicros + b.paidMicros) / 1e6, 6);
  expect(s.wages.lapsed).toBeCloseTo((a.lapsedMicros! + b.lapsedMicros!) / 1e6, 6);
  const fiscal = t.ok(w2, 'world.observe', { view: 'fiscal' });
  expect(fiscal).toMatchObject({
    publicServices: { spentByAccount: { education: { tuition: 5 }, healthcare: { care: 3 } } },
  });
  expectMoneyConserved(t.r.state);
  const m = metricsOf(t.r);
  expect(m.drivers.byType.authorised).toHaveProperty('PublicLaborCommitted');
  expect(m.drivers.attributedTo.PublicLaborCommitted).toHaveProperty('services-1');
  expect(m.drivers.byType.resident).toHaveProperty('PublicCareCharged', 2);
  expectReplayExact(t);
});

test('a student pays only what public money cannot; refused only when they cannot pay that', () => {
  const t = town({ treasury: 3, accounts: { education: 2 } });
  const student = t.ids[2]!;
  const tuition = t.r.state.world.residentStudy!.configuration.education.levelTuitionPerHour['1']!;
  // Without money of their own the course is refused: their share is tuition - 5.
  const poor = t.r.state.world.agents[student]!;
  (t.r.state.world.agents as Record<string, typeof poor>)[student] = { ...poor, balance: 0 };
  expect(t.call(student, 'world.study', { durationSeconds: 3600 }).error).toBe(
    'study-resident-share-unaffordable',
  );
  (t.r.state.world.agents as Record<string, typeof poor>)[student] = poor;
  t.ok(student, 'world.study', { durationSeconds: 3600 });
  const course = Object.values(t.r.state.world.residentStudy!.process.sessions)[0]!;
  expect(course.terms.allocation).toMatchObject({
    budgetMicros: 2e6,
    treasuryMicros: 3e6,
    residentMicros: (tuition - 5) * 1e6,
  });
  // Stopping early returns the unused tuition to each payer: account, treasury, student.
  t.advance(30 * 60_000);
  const s = Object.values(t.r.state.world.residentStudy!.process.sessions)[0]!;
  t.ok(student, 'world.stop_study', { id: s.id, expectedRevision: s.revision });
  expect(t.r.state.world.publicBudget!.serviceBalances.education).toBeCloseTo(1, 6);
  expect(t.r.state.world.treasury).toBeCloseTo(1.5, 6);
  expectMoneyConserved(t.r.state);
  metricsOf(t.r);
});

test('with offices, the mayor sets services by act; invalidating the act restores the founding terms', () => {
  const t = town({ offices: true });
  const mayor = t.ids[1]!;
  expect(t.gov().offices!.offices.find((o) => o.id === 'mayor')!.actions).toContain('set-services');
  t.ok(mayor, 'governance.stand', { office: 'mayor', statement: '我来管公共服务。' });
  for (const voter of t.ids) t.ok(voter, 'governance.elect', { office: 'mayor', candidate: mayor });
  t.advance(DAY);
  expect(t.gov().offices!.seats.mayor!.holder?.residentId).toBe(mayor);
  const founding = terms(t);
  const next = terms(t);
  next.care = { ...next.care, publicShare: 1 };
  const acted = t.ok(mayor, 'governance.act', {
    office: 'mayor',
    action: { kind: 'set-services', expectedRevision: 1, terms: next },
    text: '看病全由公家出。',
  });
  const actId = acted.id as string;
  expect(t.services().current).toMatchObject({
    revision: 2,
    terms: { care: { publicShare: 1 } },
    source: { kind: 'public-decision', proposalId: actId, actorId: mayor },
  });
  const act = t.gov().offices!.acts[actId]!;
  t.decide('undo', {
    kind: 'invalidate-decision',
    proposalId: actId,
    expectedRevision: act.revision,
    reason: '应由全体决定。',
  });
  expect(t.services().current.terms).toEqual(founding);
  expectMoneyConserved(t.r.state);
  metricsOf(t.r);
  expectReplayExact(t);
});
