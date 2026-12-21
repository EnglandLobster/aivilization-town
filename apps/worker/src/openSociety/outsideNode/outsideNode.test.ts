import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  civilization2024G2,
  civilization2024G2V2,
  civilization2024G2X10,
  civG2EndowmentOf,
  CIV_G2_X10_TOWN_IDS,
} from '@aivilization/content/civilization2024G2';
import { decidePortTrade, portReferencePriceAt, portUnitPrice } from '@aivilization/economy';
import { createEventEnvelope } from '@aivilization/sim-core';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import {
  applyWorldEvent,
  computeInternalCirculationShare,
  computeOutsideValveScale,
  type WorldEvent,
} from '@aivilization/world';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import {
  activeExportOverridesForState,
  advanceOutsideWorldNodeCadence,
  computeOutsideBalanceOfPayments,
  computeOutsideDemandWaves,
  computePopulationValve,
  defaultOutsideScaleForDefinition,
  emptyOutsideBopBucket,
  evaluateMigrantArrivalGate,
  foldOutsideBopWorldEvent,
  OUTSIDE_BOP_FOLD_VERSION,
  OUTSIDE_NODE_CADENCE_INTERVAL_MS,
  outsideWorldGovView,
  outsideWorldMarketView,
  resolveOutsideWorldNodeConfig,
  type OutsideBopFold,
} from './index';

function withTempTown(
  fn: (ctx: { readonly dir: string; readonly runtime: OpenSocietyRuntime }) => void,
  options?: Parameters<typeof createTownManifest>[0],
): void {
  const dir = mkdtempSync(join(tmpdir(), 'outside-node-test-'));
  let runtime: OpenSocietyRuntime | undefined;
  try {
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'outside-node-seed',
      ...townV2LifeFeatures(1),
      ...options,
    });
    runtime = new OpenSocietyRuntime(dir, manifest);
    fn({ dir, runtime });
  } finally {
    runtime?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('Outside World Node 0 (outside-world-node-v1)', () => {
  test('default outsideScale matches 1-town / 3-town / 10-town / N-town scale-tapering curve', () => {
    expect(computeOutsideValveScale(1)).toBe(1.0);
    expect(computeOutsideValveScale(0)).toBe(1.0);
    expect(computeOutsideValveScale(3)).toBe(0.65);
    expect(computeOutsideValveScale(10)).toBe(0.45);
    expect(computeOutsideValveScale(20)).toBe(0.3);
    expect(computeOutsideValveScale(50)).toBe(0.12);
    expect(computeOutsideValveScale(100)).toBe(0.05);
    expect(computeOutsideValveScale(200)).toBe(0.05);

    // Strictly monotonic non-increasing across N = 1..120.
    let prev = computeOutsideValveScale(1);
    for (let n = 2; n <= 120; n += 1) {
      const cur = computeOutsideValveScale(n);
      expect(cur).toBeLessThanOrEqual(prev);
      expect(cur).toBeGreaterThanOrEqual(0.05);
      prev = cur;
    }

    expect(defaultOutsideScaleForDefinition('county-town-2024-g2')).toBe(1.0);
    expect(defaultOutsideScaleForDefinition('civilization-2024-g2-v2/lingkou')).toBe(0.65);
    expect(defaultOutsideScaleForDefinition('civilization-2024-g2/chengguan')).toBe(0.65);
    expect(defaultOutsideScaleForDefinition('civilization-2024-g2-x10/shiqiao')).toBe(0.45);
    expect(defaultOutsideScaleForDefinition('civilization-10town-g2/nandu')).toBe(0.45);
    expect(defaultOutsideScaleForDefinition('civilization-ntown-g2-n20/town-01')).toBe(0.3);
    expect(defaultOutsideScaleForDefinition('civilization-ntown-g2-n50/town-01')).toBe(0.12);
    expect(defaultOutsideScaleForDefinition('civilization-ntown-g2-n100/town-01')).toBe(0.05);
    expect(defaultOutsideScaleForDefinition(undefined)).toBe(1.0);

    // Explicit federation terms override preset id defaults.
    expect(
      resolveOutsideWorldNodeConfig({
        townDefinition: {
          id: 'custom-town',
          civ: { trade: { federation: { townCount: 20 } } },
        },
      } as unknown as Parameters<typeof resolveOutsideWorldNodeConfig>[0]).outsideScale,
    ).toBe(0.3);
    expect(
      resolveOutsideWorldNodeConfig({
        townDefinition: {
          id: 'custom-town',
          civ: { trade: { federation: { townCount: 20, outsideValveScale: 0.18 } } },
        },
      } as unknown as Parameters<typeof resolveOutsideWorldNodeConfig>[0]).outsideScale,
    ).toBe(0.18);

    // Internal circulation share handles zero safely and matches exact ratio.
    expect(
      computeInternalCirculationShare({ interTownVolumeCents: 0, externalVolumeCents: 0 }),
    ).toBeNull();
    expect(
      computeInternalCirculationShare({ interTownVolumeCents: 600, externalVolumeCents: 400 }),
    ).toBe(0.6);
  });

  test('outsideScale 1.0 -> 0.5 -> 0.0 smoothly scales down and retires completely at 0', () => {
    withTempTown(({ runtime }) => {
      const bop = computeOutsideBalanceOfPayments(runtime.state);
      const runAt = (scale: number) => {
        const config = resolveOutsideWorldNodeConfig(runtime.manifest, { outsideScale: scale });
        const waves = computeOutsideDemandWaves({
          state: runtime.state,
          manifest: runtime.manifest,
          config,
          bop,
        });
        const valve = computePopulationValve({
          state: runtime.state,
          manifest: runtime.manifest,
          config,
          waves,
        });
        return { waves, valve };
      };

      const full = runAt(1.0);
      const half = runAt(0.5);
      const zero = runAt(0.0);

      expect(full.waves.active).toBe(true);
      expect(full.waves.demandWaves.length).toBeGreaterThan(0);
      expect(full.waves.rawMaterialFloor.length).toBeGreaterThan(0);
      expect(full.valve.touristBuyerQuota).toBeGreaterThan(0);

      expect(half.waves.active).toBe(true);
      expect(half.waves.rawMaterialFloor[0]!.dailyFloorQuota).toBeLessThan(
        full.waves.rawMaterialFloor[0]!.dailyFloorQuota,
      );
      expect(half.waves.demandWaves[0]!.exportQuotaToday).toBeLessThanOrEqual(
        full.waves.demandWaves[0]!.exportQuotaToday,
      );
      expect(half.valve.touristBuyerQuota).toBeLessThanOrEqual(full.valve.touristBuyerQuota);

      // Complete retirement at outsideScale === 0.
      expect(zero.waves.active).toBe(false);
      expect(zero.waves.demandWaves).toEqual([]);
      expect(zero.waves.rawMaterialFloor).toEqual([]);
      expect(zero.waves.rebalanceActive).toBe(false);
      expect(zero.valve.active).toBe(false);
      expect(zero.valve.touristBuyerQuota).toBe(0);
      expect(zero.valve.migrantInflowCap).toBe(0);
      expect(zero.valve.reason).toBe('outside-retired');

      // Cadence returns undefined immediately when retired.
      const retiredEffects = advanceOutsideWorldNodeCadence({
        state: runtime.state,
        manifest: runtime.manifest,
        requestId: 'retired-check',
        from: 0,
        now: OUTSIDE_NODE_CADENCE_INTERVAL_MS * 2,
        configOverride: { outsideScale: 0 },
      });
      expect(retiredEffects).toBeUndefined();
    });
  });

  test('demand waves are deterministic and never price exports above imports (anti-pump)', () => {
    withTempTown(({ runtime }) => {
      const bop = computeOutsideBalanceOfPayments(runtime.state);
      const config = resolveOutsideWorldNodeConfig(runtime.manifest, { outsideScale: 1.0 });
      const first = computeOutsideDemandWaves({
        state: runtime.state,
        manifest: runtime.manifest,
        config,
        bop,
      });
      const second = computeOutsideDemandWaves({
        state: runtime.state,
        manifest: runtime.manifest,
        config,
        bop,
      });
      expect(first).toEqual(second);
      for (const item of first.demandWaves) {
        expect(item.waveExportPriceCents).toBeGreaterThanOrEqual(item.baseExportPriceCents);
        expect(item.waveExportPriceCents).toBeLessThanOrEqual(item.importUnitPriceCents);
      }
    });
  });

  test('balanceOfPayments fold classifies all 4 inflows + port/online/housing outflows with zero residual', () => {
    withTempTown(({ runtime }) => {
      const base = runtime.state.world;
      const actorId = Object.keys(base.agents)[0]!;
      const at = 10 * 3_600_000;
      let world = { ...base, clock: { ...base.clock, now: at } };
      let fold: OutsideBopFold | undefined;

      const applySynthetic = (
        id: string,
        type: string,
        direction: 'in' | 'out',
        amount: number,
        reason: string,
        externalId: string,
      ) => {
        const tx = createMoneyTransfer({
          transactionId: id,
          reason,
          from:
            direction === 'in'
              ? economicAccount('external', externalId)
              : economicAccount('agent', actorId),
          to:
            direction === 'in'
              ? economicAccount('agent', actorId)
              : economicAccount('external', externalId),
          amount,
        });
        const before = world;
        const after = {
          ...world,
          moneySupply: world.moneySupply + (direction === 'in' ? amount : -amount),
        };
        const event = createEventEnvelope({
          id: `ev:${id}`,
          simulationId: runtime.manifest.simulationId,
          type,
          sequence: 1,
          occurredAt: at,
          payload: { transaction: tx },
        }) as unknown as WorldEvent;
        fold = foldOutsideBopWorldEvent(fold, { event, before, after });
        world = after;
      };

      // 4 inflow channels
      applySynthetic(
        'tx-exp',
        'PortTradeSettledV3',
        'in',
        100_000,
        'external-trade-export',
        'port',
      );
      applySynthetic(
        'tx-outwork',
        'ResidentOutworkWageSettled',
        'in',
        50_000,
        'outwork-wage',
        'outwork-employer',
      );
      applySynthetic(
        'tx-grant',
        'DefinitionTransferPosted',
        'in',
        80_000,
        'definition-transfer-superior-grant',
        'superior-government',
      );
      // PassersByServed (no embedded transaction — folded directly from event facts!)
      const beforePassers = world;
      const afterPassers = { ...world, moneySupply: world.moneySupply + 25_000 };
      const passersEvent = createEventEnvelope({
        id: 'ev:passers',
        simulationId: runtime.manifest.simulationId,
        type: 'PassersByServed',
        sequence: 2,
        occurredAt: at,
        payload: {
          at,
          servings: [
            {
              offerId: 'o1',
              offerRevision: 1,
              commodity: '一碗面',
              quantity: 10,
              unitPrice: 2_500,
              amount: 25_000,
            },
          ],
        },
      }) as unknown as WorldEvent;
      fold = foldOutsideBopWorldEvent(fold, {
        event: passersEvent,
        before: beforePassers,
        after: afterPassers,
      });
      world = afterPassers;

      // Outflows: port import (Circuit A), online import, housing import (Circuit B)
      applySynthetic(
        'tx-imp',
        'PortTradeSettledV3',
        'out',
        120_000,
        'external-trade-import',
        'port',
      );
      applySynthetic(
        'tx-onl',
        'OnlineOrderPlaced',
        'out',
        30_000,
        'online-purchase',
        'online-shop',
      );
      applySynthetic(
        'tx-hse',
        'ResidentialTierUpgraded',
        'out',
        45_000,
        'residential-tier-upgrade',
        'housing-construction',
      );

      const bop = computeOutsideBalanceOfPayments({
        world,
        outsideBop: fold,
      });
      expect(bop.source).toBe('outside-bop-fold');
      expect(bop.reconciled).toBe(true);
      expect(bop.residualCents).toBe(0);
      expect(bop.exportInflowYuan).toBe(1_000);
      expect(bop.visitorSpendInflowYuan).toBe(250);
      expect(bop.outworkRemittanceInflowYuan).toBe(500);
      expect(bop.fiscalTransferInflowYuan).toBe(800);
      expect(bop.importOutflowYuan).toBe(1_950);
      expect(bop.lifetime.importBreakdown).toEqual({
        portImportYuan: 1_200,
        onlineImportYuan: 300,
        housingImportYuan: 450,
      });
      expect(bop.netBalanceYuan).toBe(600);
      expect(bop.last24h.netBalanceYuan).toBe(600);
    });
  });

  test('sustained external deficit activates market-based export boost without printing money', () => {
    withTempTown(({ runtime }) => {
      const startMoney = runtime.state.world.moneySupply;
      const deficitFold: OutsideBopFold = {
        version: OUTSIDE_BOP_FOLD_VERSION,
        lifetime: {
          ...emptyOutsideBopBucket(),
          portImportOutflowCents: 2_500_000, // 25,000 yuan net deficit
        },
        hourlyBuckets: {
          '0': {
            ...emptyOutsideBopBucket(),
            portImportOutflowCents: 2_500_000,
          },
        },
        totalMoneyDeltaCents: -2_500_000,
        lastEventAt: 0,
      };
      const bop = computeOutsideBalanceOfPayments({
        world: runtime.state.world,
        outsideBop: deficitFold,
      });
      expect(bop.netBalanceYuan).toBe(-25_000);

      const config = resolveOutsideWorldNodeConfig(runtime.manifest, { outsideScale: 1.0 });
      const normalWaves = computeOutsideDemandWaves({
        state: runtime.state,
        manifest: runtime.manifest,
        config,
        bop: computeOutsideBalanceOfPayments({ world: runtime.state.world }),
      });
      const deficitWaves = computeOutsideDemandWaves({
        state: runtime.state,
        manifest: runtime.manifest,
        config,
        bop,
      });

      expect(normalWaves.rebalanceActive).toBe(false);
      expect(deficitWaves.rebalanceActive).toBe(true);
      expect(deficitWaves.rebalanceBoostFactor).toBeGreaterThan(1.0);
      expect(deficitWaves.rebalancePriceBonusPct).toBeGreaterThan(0);
      expect(deficitWaves.demandWaves.length).toBeGreaterThanOrEqual(
        normalWaves.demandWaves.length,
      );
      // Still strictly anti-arbitrage capped!
      for (const item of deficitWaves.demandWaves) {
        expect(item.waveExportPriceCents).toBeLessThanOrEqual(item.importUnitPriceCents);
      }
      // Never printed money into town wallets!
      expect(runtime.state.world.moneySupply).toBe(startMoney);
    });
  });

  test('tourist cadence serves eligible consumer counters and conserves money to the cent', () => {
    withTempTown(({ runtime }) => {
      const startMoney = runtime.state.world.moneySupply;
      const seller = Object.keys(runtime.state.world.agents)[0]!;
      const commerce = runtime.state.world.residentCommerce!;
      // Seed seller inventory with 20 bowls and escrow them cleanly onto the counter offer.
      const sellerAgent = runtime.state.world.agents[seller]!;
      const seededWorld = {
        ...runtime.state.world,
        agents: {
          ...runtime.state.world.agents,
          [seller]: {
            ...sellerAgent,
            inventory: { ...sellerAgent.inventory, 一碗面: 20 },
          },
        },
      };
      // Open a realistic noodle-shop counter offer at 1,200 cents (12 yuan).
      const openEvent = createEventEnvelope({
        id: 'test-open-noodle-counter',
        simulationId: runtime.manifest.simulationId,
        type: 'ResidentCommerceCommitted',
        sequence: runtime.state.worldSequence + 1,
        occurredAt: 0,
        payload: {
          policyVersion: 'resident-commerce-v1' as const,
          events: [
            {
              type: 'OfferChanged' as const,
              offer: {
                id: 'offer-tourist-noodle',
                sellerId: seller,
                kind: 'goods' as const,
                commodity: '一碗面',
                description: '热汤面',
                unitPrice: 1_200,
                maxQuantity: 30,
                placeId: Object.keys(runtime.state.world.locations)[0]!,
                deliveryMode: 'in-person' as const,
                confirmationTimeoutMs: 86_400_000,
                counter: true as const,
                shelf: 20,
                revision: 1,
                active: true,
                at: 0,
              },
            },
          ],
          transactions: [],
          stockTransfers: [
            {
              commodity: '一碗面',
              from: seller,
              to: 'escrow',
              quantity: 20,
            },
          ],
        },
      }) as unknown as WorldEvent;
      expect(commerce).toBeDefined();

      // Apply via a working projection + synthetic state to test cadence cleanly.
      const worldAfterOpen = applyWorldEvent(seededWorld, openEvent);
      const stateAfterOpen = {
        ...runtime.state,
        world: worldAfterOpen,
        worldSequence: runtime.state.worldSequence + 1,
      };
      const targetNow = OUTSIDE_NODE_CADENCE_INTERVAL_MS;
      const advanced = {
        ...stateAfterOpen,
        world: { ...worldAfterOpen, clock: { ...worldAfterOpen.clock, now: targetNow } },
      };

      const effects = advanceOutsideWorldNodeCadence({
        state: advanced,
        manifest: runtime.manifest,
        requestId: 'tourist-cadence-test',
        from: 0,
        now: targetNow,
        configOverride: { outsideScale: 1.0, autoEmitTourists: true },
      });
      expect(effects?.worldEvents).toHaveLength(1);
      const served = effects!.worldEvents![0]!;
      expect(served.type).toBe('PassersByServed');
      const worldAfterServe = applyWorldEvent(advanced.world, served);
      const expectedInflow =
        served.type === 'PassersByServed'
          ? served.payload.servings.reduce((s, r) => s + r.amount, 0)
          : 0;
      const servedQty =
        served.type === 'PassersByServed'
          ? served.payload.servings.reduce((s, r) => s + r.quantity, 0)
          : 0;
      expect(expectedInflow).toBeGreaterThan(0);
      // Shelf reserve invariant: tourists never wipe out local residents' shelf (<= 50% of 20).
      expect(servedQty).toBeLessThanOrEqual(10);
      expect(worldAfterServe.moneySupply - startMoney).toBe(expectedInflow);
      const fold = foldOutsideBopWorldEvent(undefined, {
        event: served,
        before: advanced.world,
        after: worldAfterServe,
      });
      const bop = computeOutsideBalanceOfPayments({ world: worldAfterServe, outsideBop: fold });
      expect(bop.visitorSpendInflowYuan).toBe(expectedInflow / 100);
      expect(bop.reconciled).toBe(true);
    });
  });

  test('population valve blocks migrant inflow when no jobs or housing are available', () => {
    withTempTown(({ runtime }) => {
      const bop = computeOutsideBalanceOfPayments(runtime.state);
      const config = resolveOutsideWorldNodeConfig(runtime.manifest, { outsideScale: 1.0 });
      const waves = computeOutsideDemandWaves({
        state: runtime.state,
        manifest: runtime.manifest,
        config,
        bop,
      });

      // Force zero public seat vacancies and zero residence capacity.
      const zeroLocs = Object.fromEntries(
        Object.entries(runtime.state.world.locations).map(([id, loc]) => [
          id,
          { ...loc, capacity: 0 },
        ]),
      );
      const fullPublicLabor =
        runtime.state.world.publicLabor === undefined
          ? undefined
          : {
              ...runtime.state.world.publicLabor,
              configuration: {
                ...runtime.state.world.publicLabor.configuration,
                occupationSeats: {},
              },
            };
      const noRoomState = {
        ...runtime.state,
        world: {
          ...runtime.state.world,
          locations: zeroLocs,
          ...(fullPublicLabor === undefined ? {} : { publicLabor: fullPublicLabor }),
        },
      };
      const blocked = computePopulationValve({
        state: noRoomState,
        manifest: runtime.manifest,
        config,
        waves,
      });
      expect(blocked.openJobSlots).toBe(0);
      expect(blocked.vacantRentableHomes).toBe(0);
      expect(blocked.migrantInflowCap).toBe(0);
      expect(blocked.reason).toBe('no-jobs-or-housing');

      // When real vacant housing capacity exists, migrant inflow is positive yet capped.
      const openLocs = Object.fromEntries(
        Object.entries(runtime.state.world.locations).map(([id, loc]) => [
          id,
          { ...loc, capacity: 100 },
        ]),
      );
      const openState = {
        ...noRoomState,
        world: { ...noRoomState.world, locations: openLocs },
      };
      const allowed = computePopulationValve({
        state: openState,
        manifest: runtime.manifest,
        config,
        waves,
      });
      expect(allowed.vacantRentableHomes).toBeGreaterThan(0);
      expect(allowed.migrantInflowCap).toBeGreaterThan(0);
      expect(allowed.migrantInflowCap).toBeLessThanOrEqual(config.maxMigrantsPerCycle);
    });
  });

  test('market and gov query views attach compact outsideWorld summary', () => {
    withTempTown(({ runtime }) => {
      const actor = Object.keys(runtime.state.world.agents)[0]!;
      const marketView = outsideWorldMarketView(runtime.state, runtime.manifest);
      const govView = outsideWorldGovView(runtime.state, runtime.manifest);
      expect(marketView.outsideScale).toBe(1.0);
      expect(marketView.balanceOfPayments.reconciled).toBe(true);
      expect(govView.outsideScale).toBe(1.0);
      expect(govView.balanceOfPayments.reconciled).toBe(true);

      runtime.beginTurn(actor);
      const qMarket = runtime.invoke(actor, {
        name: 'ai.query',
        arguments: { topic: 'market' },
        requestId: 'q-market-outside',
      });
      const qGov = runtime.invoke(actor, {
        name: 'ai.query',
        arguments: { topic: 'gov' },
        requestId: 'q-gov-outside',
      });
      runtime.finishTurn(actor, { summary: 'outside-node-query-check' });
      expect(qMarket.ok).toBe(true);
      expect(qGov.ok).toBe(true);
      expect(
        (qMarket.data as { data: { outsideWorld?: unknown } }).data.outsideWorld,
      ).toBeDefined();
      expect((qGov.data as { data: { outsideWorld?: unknown } }).data.outsideWorld).toBeDefined();
    });
  });

  test('civilization-2024-g2-v2 and x10 have differentiated endowments and real inter-town spreads', () => {
    const legacy = civilization2024G2('endow-test');
    const v2 = civilization2024G2V2('endow-test');
    const x10 = civilization2024G2X10('endow-test');

    // Legacy v1 remains untouched (identical ref price across all 3 towns).
    const portPrice = (
      def: ReturnType<typeof civilization2024G2V2>['towns']['lingkou'],
      commodity: string,
      direction: 'import' | 'export',
    ) => {
      const port = def.w1!.port;
      const good = port.goods.find((g) => g.commodity === commodity)!;
      const ref = portReferencePriceAt(good, def.id, 0);
      return portUnitPrice(port, good, direction, ref);
    };
    const legacyDieselLk = legacy.towns.lingkou.w1!.port.goods.find((g) => g.commodity === '柴油')!;
    const legacyDieselCg = legacy.towns.chengguan.w1!.port.goods.find(
      (g) => g.commodity === '柴油',
    )!;
    expect(legacyDieselLk.path.referencePrice).toBe(legacyDieselCg.path.referencePrice);

    // v2 differentiates all 3 towns with genuine comparative advantage & zero self-arbitrage.
    expect(civG2EndowmentOf('lingkou', 'civilization-2024-g2-v2').kind).toBe('resource-energy');
    expect(civG2EndowmentOf('hewan', 'civilization-2024-g2-v2').kind).toBe('light-manufacturing');
    expect(civG2EndowmentOf('chengguan', 'civilization-2024-g2-v2').kind).toBe('commerce-hub');

    expect(portPrice(v2.towns.lingkou, '柴油', 'export')).toBeLessThan(
      portPrice(v2.towns.chengguan, '柴油', 'import'),
    );
    expect(portPrice(v2.towns.lingkou, '砖', 'export')).toBeLessThan(
      portPrice(v2.towns.chengguan, '砖', 'import'),
    );
    expect(portPrice(v2.towns.hewan, '成衣', 'export')).toBeLessThan(
      portPrice(v2.towns.lingkou, '成衣', 'import'),
    );
    expect(portPrice(v2.towns.chengguan, '日用品', 'export')).toBeLessThan(
      portPrice(v2.towns.lingkou, '日用品', 'import'),
    );

    // No single town can arbitrage its own port on any good.
    for (const town of Object.values(v2.towns)) {
      const port = town.w1!.port;
      for (const good of port.goods) {
        const ref = portReferencePriceAt(good, town.id, 0);
        expect(portUnitPrice(port, good, 'export', ref)).toBeLessThanOrEqual(
          portUnitPrice(port, good, 'import', ref),
        );
      }
    }

    // x10 sets outsideScale 0.45 and assigns valid endowments across all 10 member towns.
    const dieselRefs = new Set<number>();
    for (const townId of CIV_G2_X10_TOWN_IDS) {
      const endow = civG2EndowmentOf(townId, 'civilization-2024-g2-x10');
      expect(endow.outsideScale).toBe(0.45);
      const town = x10.towns[townId];
      const diesel = town.w1!.port.goods.find((g) => g.commodity === '柴油')!;
      dieselRefs.add(diesel.path.referencePrice);
    }
    expect(dieselRefs.size).toBeGreaterThanOrEqual(3);
  });

  test('demand wave export override boosts execution price & depth under strict anti-arbitrage cap', () => {
    withTempTown(({ runtime }) => {
      const overrides = activeExportOverridesForState(runtime.state, runtime.manifest, {
        outsideScale: 1.0,
      });
      expect(overrides).toBeDefined();
      const retiredOverrides = activeExportOverridesForState(runtime.state, runtime.manifest, {
        outsideScale: 0,
      });
      expect(retiredOverrides).toBeUndefined();

      const terms = runtime.manifest.townDefinition!.w1!.port;
      const [commodity, override] = Object.entries(overrides!)[0]!;
      const good = terms.goods.find((g) => g.commodity === commodity)!;
      const ref = portReferencePriceAt(good, runtime.manifest.townDefinition!.id, 0);
      const baseDecision = decidePortTrade({
        terms,
        commodity,
        direction: 'export',
        quantity: 1,
        referencePrice: ref,
        usage: {},
        at: 0,
      });
      const waveDecision = decidePortTrade({
        terms,
        commodity,
        direction: 'export',
        quantity: 1,
        referencePrice: ref,
        usage: {},
        at: 0,
        exportOverride: override,
      });
      expect(baseDecision.accepted && waveDecision.accepted).toBe(true);
      if (baseDecision.accepted && waveDecision.accepted) {
        const importUnit = portUnitPrice(terms, good, 'import', ref);
        expect(waveDecision.quote.unitPrice).toBeGreaterThanOrEqual(baseDecision.quote.unitPrice);
        expect(waveDecision.quote.unitPrice).toBeLessThanOrEqual(
          Math.max(baseDecision.quote.unitPrice, Math.floor(importUnit * 0.98)),
        );
      }

      // Even a maliciously inflated override cannot breach 98% of import price.
      const capped = decidePortTrade({
        terms,
        commodity,
        direction: 'export',
        quantity: 1,
        referencePrice: ref,
        usage: {},
        at: 0,
        exportOverride: { unitPriceCents: 999_999_999, dailyDepth: good.dailyExportDepth * 2 },
      });
      expect(capped.accepted).toBe(true);
      if (capped.accepted) {
        const importUnit = portUnitPrice(terms, good, 'import', ref);
        expect(capped.quote.unitPrice).toBeLessThanOrEqual(Math.floor(importUnit * 0.98));
        expect(capped.quote.depthRemaining).toBe(good.dailyExportDepth * 2 - 1);
      }
    });
  });

  test('population valve includes private enterprise openSlots and migrant gate respects outsideScale=0', () => {
    withTempTown(({ runtime }) => {
      const zeroLocs = Object.fromEntries(
        Object.entries(runtime.state.world.locations).map(([id, loc]) => [
          id,
          { ...loc, capacity: 0 },
        ]),
      );
      const emptyPublicLabor =
        runtime.state.world.publicLabor === undefined
          ? undefined
          : {
              ...runtime.state.world.publicLabor,
              configuration: {
                ...runtime.state.world.publicLabor.configuration,
                occupationSeats: {},
              },
            };
      const firstFirm = Object.values(runtime.state.world.enterprises)[0]!;
      const filledCount = firstFirm.employeeAgentIds.length;
      const privateHiringState = {
        ...runtime.state,
        world: {
          ...runtime.state.world,
          locations: zeroLocs,
          ...(emptyPublicLabor === undefined ? {} : { publicLabor: emptyPublicLabor }),
          enterprises: {
            ...runtime.state.world.enterprises,
            [firstFirm.enterpriseId]: {
              ...firstFirm,
              status: 'active' as const,
              maxEmployees: Math.max(firstFirm.maxEmployees, filledCount + 4),
              jobPosting: {
                wageOffer: 20_000, // 200 yuan/day
                openSlots: filledCount + 4, // 4 genuine net vacancies
                postedAt: 0,
              },
            },
          },
        },
      };

      const gateActive = evaluateMigrantArrivalGate(privateHiringState, runtime.manifest, {
        outsideScale: 1.0,
      });
      expect(gateActive.valve.openJobSlots).toBe(4);
      expect(gateActive.valve.migrantInflowCap).toBeGreaterThan(0);
      expect(gateActive.allowed).toBe(true);

      const gateRetired = evaluateMigrantArrivalGate(privateHiringState, runtime.manifest, {
        outsideScale: 0,
      });
      expect(gateRetired.allowed).toBe(false);
      expect(gateRetired.reason).toBe('migrant:outside-retired');
      expect(gateRetired.migrantInflowCap).toBe(0);
    });
  });
});
