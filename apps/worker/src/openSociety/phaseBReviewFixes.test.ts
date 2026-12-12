import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createCommandEnvelope } from '@aivilization/sim-core';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import {
  applyWorldEvent,
  dispatchWorldCommand,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { openWorldPolicies, serializableWorldPolicy } from './manifest';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

/**
 * Regression fixes from the Codex Sol review (phase B). Scripted evidence only (`脚本`).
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
  const root = mkdtempSync(join(tmpdir(), 'phase-b-review-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
type Ids = [string, string, string, string, string, string, string, string];
function town(count = 8) {
  const root = directory();
  const manifest = createTownManifest({ profile: 'town-v2', count });
  const runtime = new OpenSocietyRuntime(root, manifest, STORAGE);
  clean.push(() => runtime.close());
  const ids = manifest.residents.map((r) => r.id) as Ids;
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const v = runtime.invoke(actor, { name, arguments: args, requestId: `rv-${++n}` });
    runtime.finishTurn(actor, { summary: 'Review regression test.' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown>;
  };
  const advance = (ms: number, why: string) => {
    const v = runtime.advanceTime(ms, `${why}-${runtime.state.revision}`);
    expect(v.ok, v.error).toBe(true);
  };
  const advanceTo = (at: number, why = 'advance') => {
    let guard = 0;
    while (runtime.state.world.clock.now < at) {
      if (++guard > 60) throw Error('advance-to-too-many-steps');
      advance(Math.min(DAY, at - runtime.state.world.clock.now), `${why}-${guard}`);
    }
  };
  return { root, manifest, r: runtime, ids, call, ok, advance, advanceTo };
}

test('P1-1: a published set-services act keeps the town catalogs and takes effect', () => {
  const t = town();
  const [mayor, voter1, voter2, voter3, voter4] = t.ids;
  t.ok(mayor, 'governance.stand', { office: 'mayor', statement: 'I stand.' });
  for (const id of [mayor, voter1, voter2, voter3, voter4])
    t.ok(id, 'governance.elect', { office: 'mayor', candidate: mayor });
  t.advanceTo(DAY + 2 * HOUR, 'seat');
  const status = t.ok(mayor, 'governance.status', {}) as {
    enacted: { services: { current: { revision: number; terms: Record<string, unknown> } } };
  };
  const current = status.enacted.services.current;
  const terms = structuredClone(current.terms) as {
    wagesPerHour: Record<string, number>;
    care: { feePerHour: number; publicShare: number; capacityPerHour: number };
  };
  terms.care = { ...terms.care, feePerHour: terms.care.feePerHour + 1 };
  t.ok(mayor, 'governance.act', {
    office: 'mayor',
    text: 'Raise the care fee by one.',
    action: { kind: 'set-services', expectedRevision: current.revision, terms },
  });
  const pending = Object.values(t.r.state.world.publicGovernance!.authority.offices!.acts).find(
    (a) => a.status === 'pending-notice',
  );
  expect(pending).toBeDefined();
  t.advance(2 * HOUR, 'notice');
  expect(
    Object.values(t.r.state.world.publicGovernance!.authority.offices!.acts).find(
      (a) => a.id === pending!.id,
    )!.status,
  ).toBe('in-force');
  expect(t.r.state.world.publicServices!.current.terms.care.feePerHour).toBeCloseTo(
    // The act was written in yuan; the town records cents.
    terms.care.feePerHour * 100,
    6,
  );
});

test('P1-3: the default town-v2 runs the price-preserving rebalance over its hourly cadence', () => {
  const manifest = createTownManifest({ profile: 'town-v2', count: 3 });
  const base = manifest.initialWorld;
  const apple = Object.entries(base.marketPools).find(([, p]) => p.commodity === 'Apple')!;
  const w: WorldProjection = {
    ...base,
    marketPools: {
      ...base.marketPools,
      [apple[0]]: { ...apple[1], commodityReserve: 1, currencyReserve: 100_000 },
    },
  };
  const policies = openWorldPolicies(
    manifest.seed,
    w,
    manifest.rhythm,
    undefined,
    TOWN_DEFINITION_V0,
  );
  expect('externalMarket' in policies && policies.externalMarket).toBeDefined();
  const events = dispatchWorldCommand({
    projection: w,
    policies,
    nextSequence: 1,
    command: createCommandEnvelope({
      id: 'advance-p1-3',
      simulationId: manifest.simulationId,
      source: 'system',
      type: 'AdvanceSimulationTime',
      payload: { deltaMs: HOUR },
      issuedAt: w.clock.now,
    }),
  });
  const rebalance = events.find(
    (e): e is Extract<WorldEvent, { type: 'ExternalMarketRebalanced' }> =>
      e.type === 'ExternalMarketRebalanced',
  );
  expect(rebalance).toBeDefined();
  expect(rebalance!.payload.policyVersion).toBe('external-market-liquidity-v2');
  const after = events.reduce(applyWorldEvent, w).marketPools[apple[0]]!;
  const before = 100_000 / 1;
  const spot = after.currencyReserve / after.commodityReserve;
  expect(Math.abs((spot - before) / before)).toBeLessThan(1e-12);
});

test('P2: order reads and wakes follow the enterprise’s current manager', () => {
  const t = town();
  const [owner, buyer, successor] = t.ids;
  t.ok(owner, 'world.found_enterprise', {
    enterpriseId: 'firm',
    name: 'Firm',
    occupationName: 'Cleaner',
    initialCapital: 100,
    maxEmployees: 4,
  });
  t.ok(owner, 'offers.publish', {
    id: 'firm-offer',
    kind: 'goods',
    commodity: 'Apple',
    description: 'firm apples',
    unitPrice: 5,
    maxQuantity: 4,
    asEnterpriseId: 'firm',
  });
  t.ok(buyer, 'orders.create', {
    id: 'firm-order',
    offerId: 'firm-offer',
    offerRevision: 1,
    quantity: 1,
    pickupPointId: 'market',
  });
  t.ok(owner, 'resources.offer', {
    kind: 'enterprise',
    id: 'firm',
    expectedRevision: 1,
    expectedControlVersion: 1,
    target: { kind: 'resident', id: successor },
    expiresAt: t.r.state.world.clock.now + HOUR,
    terms: 'Management only.',
  });
  t.ok(successor, 'resources.accept', {
    kind: 'enterprise',
    id: 'firm',
    expectedRevision: 2,
    expectedControlVersion: 2,
  });
  const listed = t.ok(successor, 'orders.list', {}) as { items: { id: string }[] };
  expect(listed.items.map((o) => o.id)).toContain('firm-order');
});

test('P1-3: an old town-v2 manifest reopens without the new fee ratio or externalMarket', () => {
  const m = createTownManifest({ profile: 'town-v2', count: 3 });
  const outside = m.initialWorld.outsideTrader!;
  const { maxLiquidityAdjustmentRatioPerCadence: _ratio, ...oldFee } = outside.fee!;
  void _ratio;
  const oldWorld = {
    ...m.initialWorld,
    outsideTrader: { ...outside, fee: oldFee },
  };
  const oldManifest = {
    ...m,
    initialWorld: oldWorld,
    worldPolicies: serializableWorldPolicy(
      m.seed,
      oldWorld,
      m.rhythm,
      undefined,
      TOWN_DEFINITION_V0,
    ),
  };
  const root = directory();
  const runtime = new OpenSocietyRuntime(root, oldManifest, STORAGE);
  clean.push(() => runtime.close());
  expect(runtime.state.world.outsideTrader!.fee!.maxLiquidityAdjustmentRatioPerCadence).toBe(
    undefined,
  );
});

test('P1-4: a custom fee ratio is the single source of truth for generation and replay', () => {
  const manifest = createTownManifest({ profile: 'town-v2', count: 3 });
  const outside = manifest.initialWorld.outsideTrader!;
  const apple = Object.entries(manifest.initialWorld.marketPools).find(
    ([, pool]) => pool.commodity === 'Apple',
  )!;
  const w: WorldProjection = {
    ...manifest.initialWorld,
    outsideTrader: {
      ...outside,
      fee: { ...outside.fee!, maxLiquidityAdjustmentRatioPerCadence: 0.05 },
    },
    marketPools: {
      ...manifest.initialWorld.marketPools,
      [apple[0]]: { ...apple[1], commodityReserve: 1, currencyReserve: 100_000 },
    },
  };
  const policies = openWorldPolicies(
    manifest.seed,
    w,
    manifest.rhythm,
    undefined,
    TOWN_DEFINITION_V0,
  );
  const market = 'externalMarket' in policies ? policies.externalMarket : undefined;
  expect(market).toMatchObject({ maxAdjustmentRatioPerCadence: 0.05 });
  const events = dispatchWorldCommand({
    projection: w,
    policies,
    nextSequence: 1,
    command: createCommandEnvelope({
      id: 'custom-r',
      simulationId: manifest.simulationId,
      source: 'system',
      type: 'AdvanceSimulationTime',
      payload: { deltaMs: HOUR },
      issuedAt: w.clock.now,
    }),
  });
  const rebalance = events.find((e) => e.type === 'ExternalMarketRebalanced');
  expect(rebalance).toBeDefined();
  const after = events.reduce(applyWorldEvent, w).marketPools[apple[0]]!;
  expect(Math.abs(after.commodityReserve / 1 - 1)).toBeLessThanOrEqual(0.05 + 1e-12);
});
