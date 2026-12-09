import { stableJson } from './journal';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type {
  PublicReliefSettledPayload,
  WorldCommandPolicies,
  WorldEvent,
} from '@aivilization/world';
import { createEconomicCompositionPayload } from '../marketMetrics';
import { digest, OpenSocietyJournal } from './journal';
import { serializableWorldPolicy } from './manifest';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import { buildTownReference } from './townReference';
import type { OpenSocietyState } from './types';

function policiesOf(r: OpenSocietyRuntime) {
  return (r as unknown as { policies(): WorldCommandPolicies }).policies();
}

/**
 * resident-driven-provision-v1 through the resident command surface. Scripted mechanism evidence
 * only: it says nothing about whether model residents will enact relief or what terms they choose.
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
/** Starving and weak; the others start full and only get hungry as days pass. */
const HUNGRY: Body = { energy: 80, satiety: 5, health: 30 };
function directory() {
  const root = mkdtempSync(join(tmpdir(), 'resident-provision-'));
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
/** Every unit of money is held somewhere and the supply is what was issued (no relief minted). */
function expectMoneyConserved(s: OpenSocietyState) {
  expect(totalMoney(s)).toBeCloseTo(s.world.moneySupply ?? Number.NaN, 6);
}
function town(
  input: {
    provision?: boolean;
    offices?: boolean;
    bodies?: Readonly<Record<number, Body>>;
    /** Replace the treasury (the money supply moves with it). */
    treasury?: number;
  } = {},
) {
  const root = directory();
  const m = createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count: 5,
    ...(input.provision === false ? {} : { residentProvision: true }),
    ...(input.offices ? { publicPayments: true, publicOffices: true } : {}),
  });
  const agents = { ...m.initialWorld.agents };
  m.residents.forEach(({ id }, i) => {
    agents[id] = {
      ...agents[id]!,
      inventory: {},
      physiology: input.bodies?.[i] ?? { energy: 100, satiety: 100, health: 100 },
    };
  });
  const base = m.initialWorld;
  const initialWorld = {
    ...base,
    agents,
    ...(input.treasury === undefined
      ? {}
      : {
          treasury: input.treasury,
          moneySupply: (base.moneySupply ?? 0) - (base.treasury ?? 0) + input.treasury,
        }),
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
    const v = r.invoke(actor, { name, arguments: args, requestId: `rp${++n}` });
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
  const relief = () => r.state.world.publicRelief!;
  const settlements = (): PublicReliefSettledPayload[] =>
    events('PublicReliefSettled').flatMap((e) =>
      e.type === 'PublicReliefSettled' ? [e.payload] : [],
    );
  return { root, r, ids, call, ok, gov, decide, advanceTo, events, relief, settlements };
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
const relieve = { kind: 'set-relief', terms: { axis: 'health', below: 50, amount: 20 } };

test('policy off: the free-food safety net feeds a starving resident, as before', () => {
  const t = town({ provision: false, bodies: { 0: HUNGRY } });
  expect(t.r.state.world.publicRelief).toBeUndefined();
  expect(t.r.manifest.provenance).not.toHaveProperty('residentProvision');
  expect(t.r.manifest.worldPolicies).toHaveProperty('physiologicalSafetyNet');
  t.advanceTo(3 * HOUR);
  expect(t.events('SafetyNetGranted').map((e) => e.payload)).toMatchObject([
    { agentId: t.ids[0], inventory: { Apple: 2 } },
  ]);
  expect(t.gov().grant.actions).not.toContain('set-relief');
  const d = metricsOf(t.r).drivers;
  expect(d.byType.code).toHaveProperty('SafetyNetGranted', 1);
});

test('policy on: no free food; relief residents enact is paid from the treasury, attributed, and stops when they turn it off', () => {
  const t = town({ bodies: { 0: HUNGRY } });
  const [hungry] = t.ids as [string];
  expect(t.r.manifest.provenance).toMatchObject({
    residentProvision: 'resident-driven-provision-v1',
  });
  expect(t.r.manifest.worldPolicies).not.toHaveProperty('physiologicalSafetyNet');
  expect(t.relief()).toMatchObject({ current: { revision: 1, terms: { amount: 0 } } });
  expect(t.relief().nextAt).toBeUndefined();
  // The rule is a town-wide fact, the same for everyone; the governance status shows the setting.
  expect(buildTownReference(t.r.state.world, policiesOf(t.r)).text).toContain(
    'nothing feeds a body for free',
  );
  expect(t.ok(t.ids[1]!, 'governance.status')).toMatchObject({
    enacted: { relief: { current: { revision: 1, terms: { amount: 0 } } } },
  });
  // A starving resident gets nothing for free.
  t.advanceTo(3 * HOUR);
  expect(t.events('SafetyNetGranted')).toEqual([]);
  expect(t.r.state.world.agents[hungry]!.inventory).toEqual({});
  // The terms are bounded in code.
  const tooMuch = t.call(t.ids[4]!, 'governance.propose', {
    id: 'too-much',
    text: '太多',
    action: { ...relieve, expectedRevision: 1, terms: { ...relieve.terms, amount: 51 } },
    closesAt: t.r.state.world.clock.now + t.gov().procedure.minimumVotingMs,
    expectedProcedureRevision: t.gov().procedureRevision,
  });
  expect(tooMuch.error).toBe('public-action-outside-grant-or-invalid');
  // Residents enact relief by vote; it is paid at the next daily boundary, not before.
  t.decide('relief-1', { ...relieve, expectedRevision: 1 });
  expect(t.relief()).toMatchObject({ current: { revision: 2, terms: relieve.terms }, nextAt: DAY });
  const balance = t.r.state.world.agents[hungry]!.balance;
  t.advanceTo(DAY - 1);
  expect(t.events('PublicReliefSettled')).toEqual([]);
  t.advanceTo(DAY);
  const [paid] = t.settlements();
  expect(paid).toMatchObject({
    settlement: {
      at: DAY,
      revision: 2,
      source: { kind: 'public-decision', proposalId: 'relief-1' },
      payments: [{ residentId: hungry, paid: 20, lapsed: 0 }],
      nextAt: 2 * DAY,
    },
  });
  const commit = t.r.journal.commits.find((c) => c.capability === 'system.relief')!;
  expect(commit.actorId).toBe('system');
  expect(t.r.state.world.agents[hungry]!.balance).toBeCloseTo(balance + 20, 6);
  // One whole transfer from the treasury; no money was created.
  expect(paid!.transactions).toMatchObject([
    {
      reason: 'public-relief',
      entries: [
        { account: { sector: 'treasury' }, amount: -20 },
        { account: { accountId: `agent:${hungry}` }, amount: 20 },
      ],
    },
  ]);
  expectMoneyConserved(t.r.state);
  // Residents turn it off by the same procedure; the next boundary pays nothing.
  t.decide('relief-off', {
    ...relieve,
    expectedRevision: 2,
    terms: { ...relieve.terms, amount: 0 },
  });
  expect(t.relief().nextAt).toBeUndefined();
  t.advanceTo(3 * DAY);
  expect(t.events('PublicReliefSettled')).toHaveLength(1);
  const m = metricsOf(t.r);
  expect(m.economy.byResident[hungry]!.inflow).toMatchObject({ 'treasury:public-relief': 20 });
  const d = m.drivers;
  expect(d.byType.code).not.toHaveProperty('SafetyNetGranted');
  expect(d.byType.authorised).toHaveProperty('PublicReliefSettled', 1);
  expect(d.changes).toBe(Object.values(d.counts).reduce((a, b) => a + b, 0));
  expectReplayExact(t);
});

test('when the treasury cannot pay, relief lapses: whole payments in resident order, never debt', () => {
  const t = town({ bodies: { 0: HUNGRY, 1: HUNGRY }, treasury: 30 });
  const [a, b] = t.ids as [string, string];
  t.decide('relief', { ...relieve, expectedRevision: 1 });
  t.advanceTo(2 * DAY);
  const settled = t.settlements().map((x) => x.settlement.payments);
  // The two weak residents qualify (health 30 < 50); the healthy three do not.
  expect(settled.flat().every((p) => p.measure < 50)).toBe(true);
  const paidLapsed = settled.map((day) =>
    day.map((p) => ({ residentId: p.residentId, paid: p.paid, lapsed: p.lapsed })),
  );
  expect(paidLapsed).toEqual([
    [
      { residentId: a, paid: 20, lapsed: 0 },
      { residentId: b, paid: 0, lapsed: 20 },
    ],
    [
      { residentId: a, paid: 0, lapsed: 20 },
      { residentId: b, paid: 0, lapsed: 20 },
    ],
  ]);
  expect(t.r.state.world.treasury).toBeGreaterThanOrEqual(0);
  expect(t.relief()).toMatchObject({ paid: 20, lapsed: 60 });
  expectMoneyConserved(t.r.state);
  metricsOf(t.r);
  expectReplayExact(t);
});

test('with offices, the mayor sets relief by act; invalidating the act stops it', () => {
  const t = town({ offices: true, bodies: { 0: HUNGRY } });
  const [hungry, mayor] = t.ids as [string, string];
  const seats = t.gov().offices!.offices;
  expect(seats.find((o) => o.id === 'mayor')!.actions).toContain('set-relief');
  expect(seats.find((o) => o.id === 'treasurer')!.actions).not.toContain('set-relief');
  t.ok(mayor, 'governance.stand', { office: 'mayor', statement: '我来管救济。' });
  for (const voter of t.ids) t.ok(voter, 'governance.elect', { office: 'mayor', candidate: mayor });
  t.advanceTo(DAY);
  expect(t.gov().offices!.seats.mayor!.holder?.residentId).toBe(mayor);
  const acted = t.ok(mayor, 'governance.act', {
    office: 'mayor',
    action: { ...relieve, expectedRevision: 1 },
    text: '饿着的人每天领 20。',
  });
  const actId = acted.id as string;
  expect(t.relief()).toMatchObject({
    current: { source: { kind: 'public-decision', proposalId: actId, actorId: mayor } },
    nextAt: 2 * DAY,
  });
  t.advanceTo(2 * DAY);
  expect(t.settlements().map((x) => x.settlement)).toMatchObject([
    { source: { proposalId: actId }, payments: [{ residentId: hungry, paid: 20 }] },
  ]);
  // Residents invalidate the act by their direct procedure: relief returns to what it replaced.
  const act = t.gov().offices!.acts[actId]!;
  t.decide('undo', {
    kind: 'invalidate-decision',
    proposalId: actId,
    expectedRevision: act.revision,
    reason: '救济应由全体决定。',
  });
  expect(t.relief()).toMatchObject({ current: { terms: { amount: 0 } } });
  expect(t.relief().nextAt).toBeUndefined();
  t.advanceTo(4 * DAY);
  expect(t.events('PublicReliefSettled')).toHaveLength(1);
  metricsOf(t.r);
  expectMoneyConserved(t.r.state);
  expectReplayExact(t);
});

/** The same short scripted life with the policy off and on; the drivers section of each. */
function scriptedDrivers(provision: boolean) {
  const t = town({ provision, bodies: { 0: HUNGRY } });
  const [a, b, c] = t.ids as [string, string, string];
  t.ok(a, 'messages.send', { recipientId: b, content: '我饿了。' });
  t.ok(b, 'cognition.update', { key: 'self', kind: 'self', statement: '我是谁', evidenceIds: [] });
  t.ok(c, 'world.move', { targetLocationId: 'workshop' });
  if (provision) t.decide('relief', { ...relieve, expectedRevision: 1 });
  t.advanceTo(2 * DAY);
  const m = metricsOf(t.r);
  const worldEvents = t.r.journal.commits.reduce((n, x) => n + (x.worldEvents?.length ?? 0), 0);
  expect(m.drivers.committedWorldEvents).toBe(worldEvents);
  expect(Object.values(m.drivers.counts).reduce((x, y) => x + y, 0)).toBe(m.drivers.changes);
  expectMoneyConserved(t.r.state);
  return m.drivers;
}
test('drivers: every committed world event is classified, policy off and on', () => {
  const off = scriptedDrivers(false);
  const on = scriptedDrivers(true);
  expect(off.byType.code).toHaveProperty('SafetyNetGranted');
  expect(on.byType.code).not.toHaveProperty('SafetyNetGranted');
  expect(on.byType.authorised).toHaveProperty('PublicReliefSettled', 2);
  if (process.env.PRINT_DRIVERS) console.log(JSON.stringify({ off, on }, null, 1));
});
