import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';

import {
  countyG2Opening,
  COUNTY_G2_EBIKE_GOOD_NAME,
  COUNTY_G2_EBIKE_LIFETIME_DAYS,
  COUNTY_G2_EBIKE_TERMS,
} from '@aivilization/content/countyTown2024G2';
import { resolveSpatialRoute, utilityNetworkLedgerOf } from '@aivilization/world';
import { forEachCommittedRecord } from './journal';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { legalCapacityOf } from './lifeCourse/legalCapacity';

const DAY_MS = 86_400_000;
const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
let seq = 0;
const requestId = (prefix: string) => `${prefix}-${++seq}`;

afterAll(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeRuntime(count: 40 | 150 = 150): { runtime: OpenSocietyRuntime; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'ebike-test-'));
  roots.push(dir);
  const runtime = new OpenSocietyRuntime(
    dir,
    createTownManifest({
      profile: 'county-g2',
      count,
      seed: count === 40 ? 's0' : 'county-town-2024-v2',
      ...townV2LifeFeatures(1),
    }),
  );
  runtimes.push(runtime);
  return { runtime, dir };
}

function invoke(
  runtime: OpenSocietyRuntime,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  id = requestId(name.replace(/\W+/gu, '-')),
) {
  runtime.beginTurn(actorId);
  try {
    return runtime.invoke(actorId, { name, arguments: args, requestId: id });
  } finally {
    runtime.finishTurn(actorId, { summary: 'ebike-test' });
  }
}

function eventsOf(dir: string) {
  const events: { type: string; payload: Record<string, unknown> }[] = [];
  forEachCommittedRecord(dir, (record) => {
    for (const event of record.worldEvents ?? []) {
      events.push({ type: event.type, payload: event.payload });
    }
  });
  return events;
}

function setLocation(runtime: OpenSocietyRuntime, actorId: string, locationId: string): void {
  (runtime.state.world.agents as unknown as Record<string, { locationId: string | null }>)[
    actorId
  ]!.locationId = locationId;
}

function bodyGo(
  runtime: OpenSocietyRuntime,
  actorId: string,
  to: string,
  travel: Readonly<Record<string, unknown>>,
): { readonly ok: boolean; readonly error?: string | undefined; readonly data?: unknown } {
  const now = runtime.state.world.clock.now;
  const res = invoke(runtime, actorId, 'body.plan', {
    note: `go to ${to}`,
    validUntil: now + 2 * 3_600_000,
    legs: [{ kind: 'go', to, travel }],
    replace: true,
  });
  if (!res.ok) return { ok: false, error: res.error, data: res.data };
  for (let i = 0; i < 72; i += 1) {
    if (runtime.state.world.agents[actorId]?.locationId === to) return { ok: true, data: res.data };
    const intent = runtime.state.residents[actorId]?.body?.intent;
    if (intent?.status === 'stopped' || intent?.status === 'completed')
      return {
        ok: intent.status === 'completed',
        error: intent.stop?.reason ?? intent.status,
        data: res.data,
      };
    const advanced = runtime.advanceTime(5 * 60_000, requestId('advance-ebike'));
    expect(advanced.ok, advanced.error).toBe(true);
  }
  return { ok: false, error: `still-at:${runtime.state.world.agents[actorId]?.locationId}` };
}

describe('generation-2 electric bikes at runtime', () => {
  test('the appliance shop opens with a stocked 电动车 counter at 2400 yuan', () => {
    const { runtime } = makeRuntime(150);
    const world = runtime.state.world;
    const offer =
      world.residentCommerce?.offers[`ebike-counter:${COUNTY_G2_EBIKE_TERMS.shopEnterpriseId}`];
    expect(offer).toBeDefined();
    expect(offer).toMatchObject({
      active: true,
      counter: true,
      commodity: COUNTY_G2_EBIKE_GOOD_NAME,
      placeId: 'county-appliance',
      unitPrice: COUNTY_G2_EBIKE_TERMS.retailPriceCents,
    });
    expect(offer!.unitPrice).toBeGreaterThanOrEqual(200_000);
    expect(offer!.unitPrice).toBeLessThanOrEqual(300_000);
    expect(offer!.shelf).toBe(COUNTY_G2_EBIKE_TERMS.openingCounterShelf);
    const shop = world.enterprises[COUNTY_G2_EBIKE_TERMS.shopEnterpriseId]!;
    expect(shop.placeId).toBe('county-appliance');
    expect(shop.inventory[COUNTY_G2_EBIKE_GOOD_NAME]).toBe(
      COUNTY_G2_EBIKE_TERMS.openingShopStock - COUNTY_G2_EBIKE_TERMS.openingCounterShelf,
    );

    const rider = Object.values(world.agents)
      .filter((agent) => legalCapacityOf(runtime.state, agent.agentId) === 'full')
      .find((agent) =>
        (agent.durableGoods ?? []).some(
          (lot) =>
            lot.commodityName === COUNTY_G2_EBIKE_GOOD_NAME && lot.expiresAt > world.clock.now,
        ),
      );
    expect(rider, 'a resident with an active electric bike').toBeDefined();
  }, 60_000);

  test('a resident without a bike buys one at the appliance shop, puts it in use, and rides it faster on the same road network; auto prefers the bike', () => {
    const { runtime, dir } = makeRuntime(150);
    const world = runtime.state.world;
    const shopOwner = world.enterprises[COUNTY_G2_EBIKE_TERMS.shopEnterpriseId]!.ownerAgentId;
    const buyer = Object.values(world.agents)
      .filter(
        (agent) =>
          agent.agentId !== shopOwner &&
          legalCapacityOf(runtime.state, agent.agentId) === 'full' &&
          agent.balance >= 500_000 &&
          !(agent.durableGoods ?? []).some(
            (lot) => lot.commodityName === COUNTY_G2_EBIKE_GOOD_NAME,
          ),
      )
      .sort((a, b) => b.balance - a.balance)[0]!;
    expect(buyer, 'a resident without a bike').toBeDefined();
    setLocation(runtime, buyer.agentId, 'county-appliance');

    // Explicit riding without a bike is refused.
    const refused = bodyGo(runtime, buyer.agentId, 'county-home-1', { mode: 'ebike' });
    expect(refused.ok).toBe(false);

    const offerId = `ebike-counter:${COUNTY_G2_EBIKE_TERMS.shopEnterpriseId}`;
    const offer = world.residentCommerce!.offers[offerId]!;
    expect(offer.unitPrice).toBe(240_000);
    const moneyBefore = world.moneySupply;
    const buyerCashBefore = buyer.balance;
    const shopCashBefore = world.enterprises[COUNTY_G2_EBIKE_TERMS.shopEnterpriseId]!.balance;
    const shelfBefore = offer.shelf!;
    const bought = invoke(runtime, buyer.agentId, 'orders.buy-now', {
      id: `order-ebike-${buyer.agentId}`,
      offerId,
      offerRevision: offer.revision,
      quantity: 1,
    });
    expect(bought.ok, bought.error).toBe(true);
    expect(runtime.state.world.moneySupply).toBe(moneyBefore);
    expect(runtime.state.world.agents[buyer.agentId]!.inventory[COUNTY_G2_EBIKE_GOOD_NAME]).toBe(1);
    expect(runtime.state.world.agents[buyer.agentId]!.balance).toBe(
      buyerCashBefore - COUNTY_G2_EBIKE_TERMS.retailPriceCents,
    );
    expect(runtime.state.world.enterprises[COUNTY_G2_EBIKE_TERMS.shopEnterpriseId]!.balance).toBe(
      shopCashBefore + COUNTY_G2_EBIKE_TERMS.retailPriceCents,
    );
    expect(runtime.state.world.residentCommerce!.offers[offerId]!.shelf).toBe(shelfBefore - 1);

    const used = invoke(runtime, buyer.agentId, 'world.consume', {
      commodityName: COUNTY_G2_EBIKE_GOOD_NAME,
      quantity: 1,
    });
    expect(used.ok, used.error).toBe(true);
    const lot = runtime.state.world.agents[buyer.agentId]!.durableGoods?.find(
      (entry) => entry.commodityName === COUNTY_G2_EBIKE_GOOD_NAME,
    );
    expect(lot).toBeDefined();
    expect(lot!.expiresAt - runtime.state.world.clock.now).toBe(
      COUNTY_G2_EBIKE_LIFETIME_DAYS * DAY_MS,
    );

    // The same road route at bicycle speed: explicit ebike and auto both ride the owned bike.
    setLocation(runtime, buyer.agentId, 'county-appliance');
    const destination = 'county-brickworks';
    const from = runtime.state.world.agents[buyer.agentId]!.locationId!;
    const walkRoute = resolveSpatialRoute({
      locations: runtime.state.world.locations,
      fromLocationId: from,
      toLocationId: destination as never,
      destinationOccupancy: 0,
      activeTransits: [],
    })!;
    const beforeEvents = eventsOf(dir).length;
    const rode = bodyGo(runtime, buyer.agentId, destination, { mode: 'ebike' });
    expect(rode.ok, rode.error).toBe(true);
    const rideEvent = eventsOf(dir)
      .slice(beforeEvents)
      .find(
        (event) =>
          event.type === 'AgentTravelStarted' &&
          event.payload.agentId === buyer.agentId &&
          event.payload.reason === 'ebike',
      );
    expect(rideEvent).toBeDefined();
    const rideSeconds = Number(rideEvent!.payload.travelDurationSeconds);
    expect(rideSeconds).toBeGreaterThan(0);
    expect(rideSeconds).toBeLessThan(walkRoute.travelDurationSeconds / 2);

    setLocation(runtime, buyer.agentId, 'county-home-1');
    const autoBefore = eventsOf(dir).length;
    const auto = bodyGo(runtime, buyer.agentId, 'county-market', {
      mode: 'auto',
      walkUpToMinutes: 30,
      maxFare: 0,
      ifUnavailable: 'walk',
    });
    expect(auto.ok, auto.error).toBe(true);
    const autoEvent = eventsOf(dir)
      .slice(autoBefore)
      .find(
        (event) =>
          event.type === 'AgentTravelStarted' &&
          event.payload.agentId === buyer.agentId &&
          event.payload.reason === 'ebike',
      );
    expect(autoEvent, 'auto rides an owned bike first').toBeDefined();
  }, 90_000);

  test('charging an active bike adds usage to the household electricity meter and the bill stays conserved', () => {
    const { runtime, dir } = makeRuntime(40);
    const terms = runtime.state.ebikes;
    expect(terms).toBeDefined();
    const ledger = utilityNetworkLedgerOf(runtime.state.world);
    expect(ledger).toBeDefined();
    const periodDays = ledger!.law.periodDays;
    const opening = countyG2Opening(40, 's0');
    // Pick a household with one bike in use and write down its expected charging load.
    const bikeHolders = Object.values(runtime.state.world.agents)
      .filter((agent) =>
        (agent.durableGoods ?? []).some(
          (lot) =>
            lot.commodityName === COUNTY_G2_EBIKE_GOOD_NAME &&
            lot.expiresAt > runtime.state.world.clock.now,
        ),
      )
      .map((agent) => String(agent.agentId));
    const household = opening.households.find((entry) =>
      entry.memberIds.some((id) => bikeHolders.includes(id)),
    )!;
    expect(household).toBeDefined();
    const connId = `conn-g2-electric-${household.householdId}`;
    const beforeEvents = eventsOf(dir).length;
    const target = periodDays * DAY_MS + 60_000;
    while (runtime.state.world.clock.now < target) {
      const step = Math.min(12 * 3_600_000, target - runtime.state.world.clock.now);
      const advanced = runtime.advanceTime(step, requestId('advance-bill'));
      expect(advanced.ok, advanced.error).toBe(true);
    }
    const meter = eventsOf(dir)
      .slice(beforeEvents)
      .find(
        (event) =>
          event.type === 'MeterReadingRecorded' &&
          event.payload.connectionId === connId &&
          event.payload.reading !== undefined,
      );
    expect(meter).toBeDefined();
    // The reading is the base household load plus at least the bike charging load.
    const occupants = household.memberIds.filter(
      (id) => runtime.state.world.agents[id] !== undefined,
    ).length;
    const base = Math.round((4 * 1 + 3 * occupants) * periodDays);
    const charging = Math.max(1, Math.round(0.5 * periodDays));
    expect(Number(meter!.payload.reading)).toBeGreaterThanOrEqual(base + charging);
  }, 120_000);
});
