/**
 * Starvation & basic life-loop closure tests (P0):
 * 1. Opening placement: all mind-less infants in 150-band county-g2 start at home, not school.
 * 2. Idle guardian + adult body survival: a guardian with cash/food who does nothing for 2 days
 *    stays fed themselves (`body.daily-meal`) and keeps their wards fed (`household.ward-care`).
 * 3. Giving money vs food to a ward without a mind: money transfers (`payments.transfer` and
 *    `household.care`) are refused with clear guidance; giving edible food (`world.give`) feeds
 *    the ward immediately.
 * 4. Broke / away guardian urgent wakeup: when a household has no food and no money (or guardian
 *    is away), an immediate `household-care` wake fires before the child starves (even while asleep).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { townDefinitionReference } from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { guardianOfWard, wardsWithoutMind } from './wardCare';

const HOUR_MS = 3_600_000;
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function callInTurn(
  runtime: OpenSocietyRuntime,
  actorId: string,
  request: {
    readonly name: string;
    readonly arguments: Readonly<Record<string, unknown>>;
    readonly requestId: string;
  },
) {
  runtime.beginTurn(actorId, 'test');
  try {
    return runtime.invoke(actorId, request);
  } finally {
    runtime.finishTurn(actorId, { status: 'completed', summary: 'test' });
  }
}

function advanceTo(runtime: OpenSocietyRuntime, target: number, tag: string) {
  let guard = 0;
  while (runtime.state.world.clock.now < target) {
    const delta = Math.min(86_400_000, target - runtime.state.world.clock.now);
    const res = runtime.advanceTime(delta, `${tag}-${guard++}`);
    expect(res.ok, `${tag}: ${res.error ?? 'advance failed'}`).toBe(true);
    if (guard > 200) throw new Error(`${tag}: too many advance steps`);
  }
}

/**
 * The detailed dependent body (a child's satiety, energy and health item by item), which county-g2
 * runs off (`childhood.dependentBodies`): these tests prove the care code that stays behind it.
 */
function createG2Town(seed = 'starvation-closure-1') {
  const dir = mkdtempSync(join(tmpdir(), 'starvation-closure-'));
  dirs.push(dir);
  const base = createTownManifest({
    profile: 'county-g2',
    count: 150,
    seed,
    ...townV2LifeFeatures(1),
  });
  const definition = base.townDefinition!;
  const { dependentBodies: _coarse, ...childhood } = definition.gen2!.childhood!;
  void _coarse;
  const detailed = { ...definition, gen2: { ...definition.gen2!, childhood } };
  return new OpenSocietyRuntime(dir, {
    ...base,
    townDefinition: detailed,
    provenance: { ...base.provenance, townDefinition: townDefinitionReference(detailed) },
  });
}

describe('starvation & basic life-loop closure', () => {
  test('all 9 infants in county-g2 150-band start at home; an idle guardian keeps both self and wards fed for 2 days', () => {
    const runtime = createG2Town('closure-idle');
    try {
      const wards = wardsWithoutMind(runtime.state);
      expect(wards.length).toBeGreaterThanOrEqual(9);
      for (const wardId of wards) {
        const agent = runtime.state.world.agents[wardId]!;
        expect(agent.locationId, `${wardId} should start at home`).toBe(agent.residenceLocationId);
        expect(agent.locationId).not.toBe('county-school');
      }

      const wardId = wards[0]!;
      const home = runtime.state.world.agents[wardId]!.residenceLocationId!;
      const guardianId = guardianOfWard(runtime.state, runtime.townDefinition, wardId)!.guardianId;

      // Put the guardian at home with cash and NO food in inventory, and no `eat` habit at all.
      const gAgent = runtime.state.world.agents[guardianId]!;
      if (gAgent.locationId !== home) {
        const move = callInTurn(runtime, guardianId, {
          name: 'world.move',
          arguments: { targetLocationId: home },
          requestId: 'move-guardian-home',
        });
        expect(move.ok).toBe(true);
        const arrival = runtime.state.world.transitByAgent?.[guardianId]?.arrivesAt;
        if (arrival !== undefined) advanceTo(runtime, arrival, 'arrive-home');
      }
      expect(runtime.state.world.agents[guardianId]!.locationId).toBe(home);

      // Guardian does NOTHING for 2 full simulated days (in 6-hour advance steps).
      let lowestGuardian = runtime.state.world.agents[guardianId]!.physiology.satiety;
      let lowestWard = runtime.state.world.agents[wardId]!.physiology.satiety;
      const start = runtime.state.world.clock.now;
      for (let i = 1; i <= 8; i++) {
        advanceTo(runtime, start + i * 6 * HOUR_MS, `idle-step-${i}`);
        lowestGuardian = Math.min(
          lowestGuardian,
          runtime.state.world.agents[guardianId]!.physiology.satiety,
        );
        lowestWard = Math.min(lowestWard, runtime.state.world.agents[wardId]!.physiology.satiety);
      }

      expect(runtime.state.residents[guardianId]?.deceased).toBeUndefined();
      expect(runtime.state.residents[wardId]?.deceased).toBeUndefined();
      expect(lowestGuardian).toBeGreaterThanOrEqual(20);
      expect(lowestWard).toBeGreaterThanOrEqual(35);

      const adultMeals = runtime.journal.commits.filter(
        (c) =>
          c.capability === 'body.daily-meal' &&
          (c.result as { data?: { residentId?: string } }).data?.residentId === guardianId,
      );
      const wardMeals = runtime.journal.commits.filter(
        (c) =>
          c.capability === 'household.ward-care' &&
          (c.result as { data?: { wardId?: string; outcome?: string } }).data?.wardId === wardId &&
          (c.result as { data?: { outcome?: string } }).data?.outcome !== 'guardian-away',
      );
      expect(adultMeals.length).toBeGreaterThan(0);
      expect(wardMeals.length).toBeGreaterThan(0);
    } finally {
      runtime.close();
    }
  }, 120_000);

  test('money transfers to a mind-less ward are refused; giving edible food immediately feeds them', () => {
    const runtime = createG2Town('closure-give');
    try {
      const wardId = wardsWithoutMind(runtime.state)[0]!;
      const home = runtime.state.world.agents[wardId]!.residenceLocationId!;
      const guardianId = guardianOfWard(runtime.state, runtime.townDefinition, wardId)!.guardianId;

      // Move guardian to ward's home and make ward hungry.
      const move = callInTurn(runtime, guardianId, {
        name: 'world.move',
        arguments: { targetLocationId: home },
        requestId: 'move-for-give',
      });
      if (move.ok) {
        const arrival = runtime.state.world.transitByAgent?.[guardianId]?.arrivesAt;
        if (arrival !== undefined) advanceTo(runtime, arrival, 'arrive-for-give');
      }
      // Advance 12h so ward satiety drops below 80.
      advanceTo(runtime, runtime.state.world.clock.now + 12 * HOUR_MS, 'make-hungry');

      const wardBalBefore = runtime.state.world.agents[wardId]!.balance;
      // 1. Direct money transfer (`payments.transfer`) must be refused cleanly.
      const pay = callInTurn(runtime, guardianId, {
        name: 'payments.transfer',
        arguments: { targetId: wardId, amount: 50, note: '给孩子买吃的' },
        requestId: 'pay-ward-money',
      });
      expect(pay.ok).toBe(false);
      expect(pay.error).toBe('ward-cannot-spend-money');
      expect(JSON.stringify(pay.data)).toContain(home);
      expect(runtime.state.world.agents[wardId]!.balance).toBe(wardBalBefore);

      // 2. Household care payment (`household.care`) to a mind-less ward must also be refused.
      const care = callInTurn(runtime, guardianId, {
        name: 'household.care',
        arguments: { patientId: wardId, amount: 50 },
        requestId: 'care-ward-money',
      });
      expect(care.ok).toBe(false);
      expect(care.error).toBe('ward-cannot-spend-money');
      expect(runtime.state.world.agents[wardId]!.balance).toBe(wardBalBefore);

      // 3. Place menu must NOT offer "给家里人 <ward> 垫钱".
      const ctx = runtime.context(guardianId) as { placeMenu?: { lines: readonly string[] } };
      expect(
        (ctx.placeMenu?.lines ?? []).some((line) => line.includes(wardId) && line.includes('垫钱')),
      ).toBe(false);

      // 4. Giving edible food (`world.give`) immediately feeds the ward!
      const buy = callInTurn(runtime, guardianId, {
        name: 'world.import',
        arguments: { commodityName: '大米', quantity: 2 },
        requestId: 'buy-rice-for-ward',
      });
      expect(buy.ok).toBe(true);
      const satBefore = runtime.state.world.agents[wardId]!.physiology.satiety;
      const gave = callInTurn(runtime, guardianId, {
        name: 'world.give',
        arguments: { targetAgentId: wardId, commodityName: '大米', quantity: 1, note: '喂孩子' },
        requestId: 'give-rice-to-ward',
      });
      expect(gave.ok).toBe(true);
      const satAfter = runtime.state.world.agents[wardId]!.physiology.satiety;
      expect(satAfter).toBeGreaterThan(satBefore);
      expect((gave.data as { fedWard?: { wardId?: string } }).fedWard?.wardId).toBe(wardId);
    } finally {
      runtime.close();
    }
  }, 120_000);

  test('when a guardian is away (or broke), an immediate household-care wake fires before the child starves', () => {
    const runtime = createG2Town('closure-wake');
    try {
      const wardId = wardsWithoutMind(runtime.state)[0]!;
      const home = runtime.state.world.agents[wardId]!.residenceLocationId!;
      const guardianId = guardianOfWard(runtime.state, runtime.townDefinition, wardId)!.guardianId;

      // Ensure guardian is NOT at home (starts at county-grocery, away from county-home-1).
      expect(runtime.state.world.agents[guardianId]!.locationId).not.toBe(home);

      // Advance up to 2 days (well before starvation death at ~4 days).
      const start = runtime.state.world.clock.now;
      let wokeForWard = false;
      let wakeSummary = '';
      for (let i = 1; i <= 16; i++) {
        const target = start + i * 3 * HOUR_MS;
        let guard = 0;
        while (runtime.state.world.clock.now < target) {
          const delta = Math.min(86_400_000, target - runtime.state.world.clock.now);
          const res = runtime.advanceTime(delta, `away-step-${i}-${guard++}`);
          expect(res.ok).toBe(true);
          const pending = runtime.state.residents[guardianId]?.attention?.pending ?? [];
          const hit = pending.find(
            (s) =>
              s.type === 'household-care' && s.urgency === 'immediate' && s.key.includes(wardId),
          );
          if (hit !== undefined) {
            wokeForWard = true;
            wakeSummary = hit.summary;
            break;
          }
          if (guard > 200) throw new Error('away-step: too many steps');
        }
        if (wokeForWard) break;
      }

      expect(
        wokeForWard,
        JSON.stringify({
          guardianId,
          wardId,
          gBal: runtime.state.world.agents[guardianId]?.balance,
          gInv: runtime.state.world.agents[guardianId]?.inventory,
          gLoc: runtime.state.world.agents[guardianId]?.locationId,
          wSat: runtime.state.world.agents[wardId]?.physiology.satiety,
          wLoc: runtime.state.world.agents[wardId]?.locationId,
          pending: runtime.state.residents[guardianId]?.attention?.pending,
          delivered: runtime.state.residents[guardianId]?.attention?.delivered,
        }),
      ).toBe(true);
      expect(wakeSummary).toContain(wardId);
      expect(wakeSummary).toContain(home);
      expect(runtime.state.residents[wardId]?.deceased).toBeUndefined();
      // Stakes ledger must also show the child's location and put hungry children first.
      const ctx = runtime.context(guardianId) as {
        stakes?: { lines: readonly { text: string; critical?: boolean }[] };
      };
      const firstLine = ctx.stakes?.lines[0];
      expect(firstLine?.text).toContain(wardId);
      expect(firstLine?.text).toContain(home);
      expect(firstLine?.critical).toBe(true);
    } finally {
      runtime.close();
    }
  }, 120_000);

  test('a broke household with no food and no money wakes the guardian (even while sleeping) before the child starves', () => {
    const runtime = createG2Town('closure-broke');
    try {
      const wards = wardsWithoutMind(runtime.state);
      const wardId =
        wards.find((id) => {
          const g = guardianOfWard(runtime.state, runtime.townDefinition, id)?.guardianId;
          return (
            g !== undefined && Object.keys(runtime.state.world.agents[g]!.inventory).length === 0
          );
        }) ?? wards[0]!;
      const home = runtime.state.world.agents[wardId]!.residenceLocationId!;
      const guardianId = guardianOfWard(runtime.state, runtime.townDefinition, wardId)!.guardianId;

      // Move guardian home so co-location holds.
      if (runtime.state.world.agents[guardianId]!.locationId !== home) {
        const move = callInTurn(runtime, guardianId, {
          name: 'world.move',
          arguments: { targetLocationId: home },
          requestId: `move-broke-home-${guardianId}`,
        });
        expect(move.ok).toBe(true);
        const arrival = runtime.state.world.transitByAgent?.[guardianId]?.arrivesAt;
        if (arrival !== undefined) advanceTo(runtime, arrival, `arrive-broke-home-${guardianId}`);
      }

      // Drain all cash from guardian (money conserved) so this household has 0 cash and 0 food.
      const otherAdult = Object.keys(runtime.state.world.agents).find(
        (id) =>
          id !== guardianId &&
          id !== wardId &&
          runtime.state.lifeCourse?.residents[id]?.brain === 'full',
      )!;
      const gBalYuan = Number((runtime.state.world.agents[guardianId]!.balance / 100).toFixed(2));
      if (gBalYuan > 0) {
        const drain = callInTurn(runtime, guardianId, {
          name: 'payments.transfer',
          arguments: { targetId: otherAdult, amount: gBalYuan, note: 'clear-cash' },
          requestId: 'drain-guardian',
        });
        expect(drain.ok).toBe(true);
      }
      expect(runtime.state.world.agents[guardianId]!.balance).toBe(0);
      expect(Object.keys(runtime.state.world.agents[guardianId]!.inventory)).toHaveLength(0);
      // Put guardian to sleep for 8h; when they wake and ward drops below 35 with 0 cash & 0 food,
      // an immediate `household-care` wake must fire before starvation.
      callInTurn(runtime, guardianId, {
        name: 'world.sleep',
        arguments: { durationHours: 8 },
        requestId: 'sleep-guardian',
      });

      const start = runtime.state.world.clock.now;
      let wokeForWard = false;
      let wakeSummary = '';
      for (let i = 1; i <= 16; i++) {
        const target = start + i * 3 * HOUR_MS;
        let guard = 0;
        while (runtime.state.world.clock.now < target) {
          const delta = Math.min(86_400_000, target - runtime.state.world.clock.now);
          const res = runtime.advanceTime(delta, `broke-step-${i}-${guard++}`);
          expect(res.ok).toBe(true);
          const pending = runtime.state.residents[guardianId]?.attention?.pending ?? [];
          const hit = pending.find(
            (s) =>
              s.type === 'household-care' && s.urgency === 'immediate' && s.key.includes(wardId),
          );
          if (hit !== undefined) {
            wokeForWard = true;
            wakeSummary = hit.summary;
            break;
          }
          if (guard > 200) throw new Error('broke-step: too many steps');
        }
        if (wokeForWard) break;
      }

      expect(
        wokeForWard,
        JSON.stringify({
          guardianId,
          wardId,
          gBal: runtime.state.world.agents[guardianId]?.balance,
          gInv: runtime.state.world.agents[guardianId]?.inventory,
          gLoc: runtime.state.world.agents[guardianId]?.locationId,
          wSat: runtime.state.world.agents[wardId]?.physiology.satiety,
          wLoc: runtime.state.world.agents[wardId]?.locationId,
          pending: runtime.state.residents[guardianId]?.attention?.pending,
          delivered: runtime.state.residents[guardianId]?.attention?.delivered,
        }),
      ).toBe(true);
      expect(wakeSummary).toContain(wardId);
      expect(wakeSummary).toContain('没吃的也没钱买');
      expect(runtime.state.residents[wardId]?.deceased).toBeUndefined();
    } finally {
      runtime.close();
    }
  }, 120_000);

  test('body.daily-meal and wardCare buy from the cheapest stocked local food shop (shop gets cash, shelf drops, money conserved), importing only when no local seller has food', () => {
    const runtime = createG2Town('closure-local-shop');
    try {
      // Find two active enterprises with distinct owners so we can stock two local counters at
      // different prices and verify cheapest-local preference + shop revenue + shelf deduction.
      const enterprises = Object.values(runtime.state.world.enterprises).filter(
        (e) =>
          e.status === 'active' &&
          e.placeId !== null &&
          runtime.state.world.agents[e.ownerAgentId]?.locationId === e.placeId,
      );
      expect(enterprises.length).toBeGreaterThanOrEqual(2);
      const priceyShop = enterprises[0]!;
      const cheapShop = enterprises[1]!;

      // Pick a ward + guardian who is neither owner, starts with no inventory, and move guardian home.
      const wardId = wardsWithoutMind(runtime.state).find((id) => {
        const g = guardianOfWard(runtime.state, runtime.townDefinition, id)?.guardianId;
        return (
          g !== undefined &&
          g !== priceyShop.ownerAgentId &&
          g !== cheapShop.ownerAgentId &&
          Object.keys(runtime.state.world.agents[g]!.inventory).length === 0
        );
      })!;
      expect(wardId).toBeDefined();
      const home = runtime.state.world.agents[wardId]!.residenceLocationId!;
      const guardianId = guardianOfWard(runtime.state, runtime.townDefinition, wardId)!.guardianId;

      if (runtime.state.world.agents[guardianId]!.locationId !== home) {
        const move = callInTurn(runtime, guardianId, {
          name: 'world.move',
          arguments: { targetLocationId: home },
          requestId: 'move-local-shop-guardian',
        });
        expect(move.ok).toBe(true);
        const arrival = runtime.state.world.transitByAgent?.[guardianId]?.arrivesAt;
        if (arrival !== undefined) advanceTo(runtime, arrival, 'arrive-local-shop-guardian');
      }

      // Stock both local shops with 大米 via ordinary import + offers.publish (counter = true).
      // Use a generous shelf on cheapShop so all hungry residents in the 150-band town are served
      // locally without exhausting the shelf mid-window.
      const publishCounter = (
        shop: (typeof enterprises)[number],
        offerId: string,
        unitPriceYuan: number,
        shelf: number,
      ) => {
        const imp = callInTurn(runtime, shop.ownerAgentId, {
          name: 'world.import',
          arguments: { commodityName: '大米', quantity: shelf },
          requestId: `stock-import-${offerId}`,
        });
        expect(imp.ok, `import ${offerId}: ${imp.error ?? ''}`).toBe(true);
        const pub = callInTurn(runtime, shop.ownerAgentId, {
          name: 'offers.publish',
          arguments: {
            id: offerId,
            kind: 'goods',
            commodity: '大米',
            description: '本地大米柜台',
            unitPrice: unitPriceYuan,
            maxQuantity: shelf,
            placeId: shop.placeId!,
            counter: true,
            shelf,
          },
          requestId: `publish-${offerId}`,
        });
        expect(pub.ok, `publish ${offerId}: ${pub.error ?? ''}`).toBe(true);
      };

      publishCounter(priceyShop, 'local-rice-pricey', 8, 50);
      publishCounter(cheapShop, 'local-rice-cheap', 4, 400);

      const cheapSellerBefore = runtime.state.world.agents[cheapShop.ownerAgentId]!.balance;
      const commitsBefore = runtime.journal.commits.length;

      // Advance 36h so BOTH wardCare (below 60) and body.daily-meal (below 40) trigger.
      advanceTo(runtime, runtime.state.world.clock.now + 36 * HOUR_MS, 'local-shop-eat');

      const newCommits = runtime.journal.commits.slice(commitsBefore);
      const guardianMeals = newCommits.filter(
        (c) =>
          c.capability === 'body.daily-meal' &&
          (c.result as { data?: { residentId?: string } }).data?.residentId === guardianId,
      );
      const wardMeals = newCommits.filter(
        (c) =>
          c.capability === 'household.ward-care' &&
          (c.result as { data?: { wardId?: string; outcome?: string } }).data?.wardId === wardId &&
          (c.result as { data?: { outcome?: string } }).data?.outcome === 'bought-and-fed',
      );

      expect(guardianMeals.length).toBeGreaterThan(0);
      expect(wardMeals.length).toBeGreaterThan(0);

      // Every meal purchase by guardian/ward must come from the CHEAP local counter, NOT import!
      for (const commit of [...guardianMeals, ...wardMeals]) {
        const data = (commit.result as { data?: { offerId?: string; outcome?: string } }).data;
        if (data?.outcome === 'fed') continue;
        expect(data?.offerId).toBe('local-rice-cheap');
        expect(
          (commit.worldEvents ?? []).some((e) => e.type === 'ExternalTradeExecuted'),
          'must not import while local counter has stock',
        ).toBe(false);
        expect(
          (commit.worldEvents ?? []).some((e) => e.type === 'ResidentCommerceCommitted'),
          'must execute ordinary counter commerce event',
        ).toBe(true);
      }

      // Cheap shop's shelf went down and seller received the money.
      const cheapOfferAfter = runtime.state.world.residentCommerce!.offers['local-rice-cheap']!;
      expect(cheapOfferAfter.shelf!).toBeLessThan(400);
      const cheapSellerAfter = runtime.state.world.agents[cheapShop.ownerAgentId]!.balance;
      expect(cheapSellerAfter).toBeGreaterThan(cheapSellerBefore);

      // Withdraw both local counters (zero local food in town) -> body falls back to import.
      const w1 = callInTurn(runtime, cheapShop.ownerAgentId, {
        name: 'offers.withdraw',
        arguments: { id: 'local-rice-cheap', expectedRevision: cheapOfferAfter.revision },
        requestId: 'withdraw-cheap',
      });
      const priceyOfferNow = runtime.state.world.residentCommerce!.offers['local-rice-pricey']!;
      const w2 = callInTurn(runtime, priceyShop.ownerAgentId, {
        name: 'offers.withdraw',
        arguments: { id: 'local-rice-pricey', expectedRevision: priceyOfferNow.revision },
        requestId: 'withdraw-pricey',
      });
      expect(w1.ok && w2.ok).toBe(true);

      const beforeFallback = runtime.journal.commits.length;
      advanceTo(runtime, runtime.state.world.clock.now + 36 * HOUR_MS, 'fallback-import');
      const fallbackImports = runtime.journal.commits
        .slice(beforeFallback)
        .filter(
          (c) =>
            c.capability === 'body.daily-meal' &&
            (c.result as { data?: { outcome?: string } }).data?.outcome === 'bought-and-fed' &&
            (c.worldEvents ?? []).some((e) => e.type === 'ExternalTradeExecuted'),
        );
      expect(fallbackImports.length).toBeGreaterThan(0);
    } finally {
      runtime.close();
    }
  }, 120_000);
});
