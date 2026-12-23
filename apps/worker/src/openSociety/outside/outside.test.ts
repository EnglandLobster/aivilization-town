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
import {
  createMoneyTransfer,
  economicAccount,
  portQuote,
  portReferencePriceAt,
  portUnitPrice,
} from '@aivilization/economy';
import { createEventEnvelope } from '@aivilization/sim-core';
import { handleAgentTradePortCommand, type WorldEvent } from '@aivilization/world';
import { createTownManifest, townLifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { applyOpenSocietyEffects } from '../state';
import {
  computeOutsideBalanceOfPayments,
  foldOutsideBopWorldEvent,
  outsidePortOf,
  tradeDrainOn,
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
      ...townLifeFeatures(1),
      ...options,
    });
    runtime = new OpenSocietyRuntime(dir, manifest);
    fn({ dir, runtime });
  } finally {
    runtime?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('the outside', () => {
  test('the outside closes each day once: what a trade settles at is what was read, and a replay ends in the same book', () => {
    withTempTown(({ dir, runtime }) => {
      const DAY = 86_400_000;
      const firm = runtime.state.world.enterprises['mill']!;
      const trade = (direction: 'import' | 'export', quantity: number, id: string) => {
        const port = outsidePortOf(runtime.state, runtime.manifest)!;
        const quote = portQuote(port, '小麦', direction, runtime.state.world.clock.now)!;
        const landed = handleAgentTradePortCommand({
          command: {
            id,
            simulationId: runtime.manifest.simulationId,
            issuedAt: runtime.state.world.clock.now,
            actorId: firm.ownerAgentId,
            payload: { commodity: '小麦', direction, quantity, asEnterpriseId: 'mill' },
          },
          projection: runtime.state.world,
          nextSequence: runtime.state.worldSequence + 1,
          port,
        });
        if (landed.status !== 'accepted') throw new Error(JSON.stringify(landed));
        expect(landed.event.payload.unitPrice).toBe(quote.unitPrice);
        const after = applyOpenSocietyEffects(runtime.state, { worldEvents: [landed.event] });
        expect(after.w1!.port).toEqual(landed.port.book);
      };
      trade('import', 400, 'buy');

      expect(runtime.state.w1!.port.rescue).toBe(true);
      for (let guard = 0; runtime.state.world.clock.now < 3 * DAY && guard < 5_000; guard += 1)
        runtime.advanceTime(Math.min(DAY, 3 * DAY - runtime.state.world.clock.now), `day-${guard}`);
      expect(runtime.state.world.clock.now).toBe(3 * DAY);
      expect(runtime.state.w1!.port.reviewedAt).toBe(3 * DAY);

      const { manifest, state } = runtime;
      runtime.close();
      const again = new OpenSocietyRuntime(dir, manifest);
      expect(again.state.w1!.port).toEqual(state.w1!.port);
      again.close();
    });
  }, 60_000);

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
      applySynthetic('tx-exp', 'PortTradeSettled', 'in', 100_000, 'external-trade-export', 'port');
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
      applySynthetic('tx-imp', 'PortTradeSettled', 'out', 120_000, 'external-trade-import', 'port');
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
      // Public works and the rescue itself are no part of what trade carries off.
      expect(tradeDrainOn(fold, 0)).toBe(120_000 + 30_000 - 100_000 - 25_000);
      const worksAt = world;
      const works = createEventEnvelope({
        id: 'ev:works',
        simulationId: runtime.manifest.simulationId,
        type: 'PublicInfraUpgraded',
        sequence: 3,
        occurredAt: at,
        payload: {
          transaction: createMoneyTransfer({
            transactionId: 'tx-works',
            reason: 'external-trade-import',
            from: economicAccount('treasury', 'town'),
            to: economicAccount('external', 'port'),
            amount: 400_000,
          }),
        },
      }) as unknown as WorldEvent;
      const withWorks = foldOutsideBopWorldEvent(fold, {
        event: works,
        before: worksAt,
        after: { ...worksAt, moneySupply: worksAt.moneySupply - 400_000 },
      });
      if (passersEvent.type !== 'PassersByServed') throw new Error('not the visitors');
      const asRescue = createEventEnvelope({
        id: 'ev:rescue',
        simulationId: runtime.manifest.simulationId,
        type: 'PassersByServed',
        sequence: 4,
        occurredAt: at,
        payload: { ...passersEvent.payload, rescue: true as const },
      }) as unknown as WorldEvent;
      const withRescue = foldOutsideBopWorldEvent(withWorks, {
        event: asRescue,
        before: beforePassers,
        after: afterPassers,
      });
      expect(withRescue!.lifetime.publicWorksOutflowCents).toBe(400_000);
      expect(withRescue!.lifetime.rescueSpendInflowCents).toBe(25_000);
      expect(tradeDrainOn(withRescue, 0)).toBe(tradeDrainOn(fold, 0));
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

    // x10 assigns valid endowments across all 10 member towns.
    const dieselRefs = new Set<number>();
    for (const townId of CIV_G2_X10_TOWN_IDS) {
      expect(civG2EndowmentOf(townId, 'civilization-2024-g2-x10')).toBeDefined();
      const town = x10.towns[townId];
      const diesel = town.w1!.port.goods.find((g) => g.commodity === '柴油')!;
      dieselRefs.add(diesel.path.referencePrice);
    }
    expect(dieselRefs.size).toBeGreaterThanOrEqual(3);
  });
});
