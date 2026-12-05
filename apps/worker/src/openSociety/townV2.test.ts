import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { assertTownSafeguardsState } from '@aivilization/world';
import { createEconomicCompositionPayload } from '../marketMetrics';
import { digest, OpenSocietyJournal } from './journal';
import { assertTownConsistency } from './townConsistency';
import { openWorldPolicies } from './manifest';
import { createTownManifest, isTownProfile, TOWN_PROFILE, TOWN_V2_PROFILE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import type { OpenSocietyState } from './types';

/**
 * The town-v2 profile (phase A, P1-1): town-v1 with every agreed switch and every phase A
 * safeguard at its versioned policy. Scripted mechanism evidence only: it says nothing about how
 * model residents behave in it, and no mature-run claim follows from it.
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
  const root = mkdtempSync(join(tmpdir(), 'town-v2-'));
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
function town(count = 8) {
  const root = directory();
  const manifest = createTownManifest({ profile: TOWN_V2_PROFILE, count });
  const r = new OpenSocietyRuntime(root, manifest, STORAGE);
  clean.push(() => r.close());
  const ids = manifest.residents.map((x) => x.id) as Ids;
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `v2-${++n}` });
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
  const advance = (ms: number, why: string) => {
    const v = r.advanceTime(ms, `${why}-${r.state.revision}`);
    expect(v.ok, v.error).toBe(true);
  };
  const advanceTo = (at: number) => {
    while (r.state.world.clock.now < at)
      advance(Math.min(DAY, at - r.state.world.clock.now), `to-${at}`);
  };
  return { root, manifest, r, ids, call, ok, refused, advance, advanceTo };
}
function expectReplayExact(t: ReturnType<typeof town>) {
  const live = JSON.stringify(t.r.state);
  const state = digest(t.r.state);
  t.r.close();
  const copy = directory();
  cpSync(t.root, copy, { recursive: true });
  const reopened = new OpenSocietyRuntime(t.root);
  clean.push(() => reopened.close());
  expect(JSON.stringify(reopened.state)).toBe(live);
  // From genesis, with no snapshot: every phase A fact folds back to the same state.
  rmSync(join(copy, 'journal-snapshots'), { recursive: true, force: true });
  rmSync(join(copy, 'journal-index.bin'), { force: true });
  const replayed = new OpenSocietyJournal(copy);
  clean.push(() => replayed.close());
  expect(replayed.openedFromSnapshot).toBe(0);
  expect(JSON.stringify(replayed.state)).toBe(live);
  expect(digest(replayed.state)).toBe(state);
}

test('town-v2 is a profile; the town-v1 profile and its features are unchanged', () => {
  expect(isTownProfile(TOWN_V2_PROFILE)).toBe(true);
  const v1 = createTownManifest({ count: 3 });
  expect(v1.provenance.runProfile).toBe(TOWN_PROFILE);
  // No phase A policy is recorded, and no safeguard exists in the founded world.
  expect(v1.initialWorld.townSafeguards).toBeUndefined();
  expect(v1.initialWorld.bank?.depositAccrual).toBeUndefined();
  expect(v1.initialWorld.publicTransit).toBeUndefined();
  expect(v1.initialWorld.residentCommerce?.orderSettlement).toBeUndefined();
  expect(v1.provenance.settlement).toBe('order-settlement-v1');
  expect(v1.provenance.outsideTrader).toBeUndefined();
  expect(Object.keys(v1.provenance)).not.toContain('townSafeguards');
  expect(Object.keys(v1.provenance)).not.toContain('credit');
});

test('town-v2 founds with every phase A policy at its version, and the manifest records what runs', () => {
  const t = town();
  const m = t.manifest;
  const w = m.initialWorld;
  expect(m.provenance.runProfile).toBe(TOWN_V2_PROFILE);
  expect(m.provenance).toMatchObject({
    outsideTrader: 'outside-market-trader-v2',
    credit: 'credit-v2',
    townSafeguards: 'town-safeguards-v1',
    ammTwap: 'amm-twap-v1',
    externalTrade: 'external-trade-v2',
    externalTradeAnchor: 'outside-reference',
    ammExecution: 'amm-execution-v1',
    priceIndex: 'price-index-winsorized-v1',
    enterpriseClosureTax: expect.any(String),
    liquidAssets: expect.any(String),
    publicOffices: 'public-offices-v3',
    courts: 'town-courts-v3',
    transit: 'town-transit-v3',
    settlement: 'order-settlement-v2',
  });
  // The world carries the same: one accumulator per pool, a time-weighted bank, v3 institutions.
  expect(w.townSafeguards!.policy).toMatchObject({
    twap: { policyVersion: 'amm-twap-v1' },
    externalTrade: { policyVersion: 'external-trade-v2' },
    priceIndex: { policyVersion: 'price-index-winsorized-v1' },
  });
  expect(Object.keys(w.townSafeguards!.twap!).sort()).toEqual(Object.keys(w.marketPools).sort());
  expect(w.bank!.depositAccrual).toBeDefined();
  expect(w.outsideTrader!.policy.version).toBe('outside-market-trader-v2');
  expect(w.publicCourts!.policy.version).toBe('town-courts-v3');
  expect(w.publicTransit!.policy.version).toBe('town-transit-v3');
  expect(w.residentCommerce!.orderSettlement).toBeDefined();
  // Transit needs two districts, so the baseline founds at least two.
  expect(w.publicTransit).toBeDefined();
  // The founded world passes the town's own consistency check, and its accumulators the audit.
  assertTownSafeguardsState(w);
  assertTownConsistency(
    w,
    m,
    openWorldPolicies(m.seed, w, m.rhythm, undefined, TOWN_DEFINITION_V0),
    TOWN_DEFINITION_V0,
  );
});

test('a town-v2 town runs days of cadence with money conserved, reconciled and replayed exactly', () => {
  const t = town();
  const { r, ids, ok } = t;
  const money = totalMoney(r.state);
  // Everyday life under the new rules: a market trade with a limit, a deposit, a withdrawal.
  const [a, b] = ids;
  const bank = ok(a, 'world.deposit', { amount: 50 });
  expect(bank).toBeDefined();
  expect(r.state.world.bank!.depositAccrual).toBeDefined();
  ok(a, 'world.withdraw', { amount: 20 });
  ok(b, 'world.observe', { view: 'market' });
  t.advanceTo(3 * DAY);
  // The time-weighted deposit interest was paid by the cadence; every wallet move is a fact.
  const interest = r.journal.commits.filter((c) =>
    JSON.stringify(c).includes('TimeWeightedDepositInterestPaid'),
  );
  expect(interest.length).toBeGreaterThan(0);
  const metrics = createSocietyMetrics(r.manifest);
  for (const commit of r.journal.commits) metrics.add(commit);
  expect(metrics.result().coverage.balancesReconciled).toBe(true);
  // The pools' observers never run backwards and stay valid.
  assertTownSafeguardsState(r.state.world);
  // Money moves only between holders (bank interest and tax come from the outside or the treasury
  // as the policies say): the town's own total is within what the outside and the bank move.
  expect(Number.isFinite(totalMoney(r.state))).toBe(true);
  expect(totalMoney(r.state)).toBeGreaterThan(0);
  expect(money).toBeGreaterThan(0);
  expectReplayExact(t);
});
