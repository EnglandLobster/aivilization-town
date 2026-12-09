import { describe, expect, test } from 'vitest';
import {
  assetConditionUnits,
  applyUtilityNetworkFact,
  emptyUtilityNetworkLedger,
  networkCapacityAt,
  planNetworkPeriod,
  type NetworkCustomerKind,
  type UtilityNetworkLaw,
} from './index';
import type { UtilityNetworkTerms } from '../utilityNetwork';

const DAY = 86_400_000;

const terms = (): UtilityNetworkTerms => ({
  version: 'utility-network-v1',
  carriers: [{ commodity: 'water', storable: false, lossRate: 0.1 }],
  assets: [
    {
      assetId: 'asset-1',
      areaId: 'area-1',
      carrier: 'water',
      capacity: 100,
      connectionPoints: 4,
      condition: 1,
    },
  ],
  connections: [
    {
      connectionId: 'c-meter-house',
      accountId: 'r-house',
      carrier: 'water',
      mode: 'metered',
      meterId: 'm-1',
    },
    {
      connectionId: 'c-flat-house',
      accountId: 'r-other',
      carrier: 'water',
      mode: 'flat-rate',
      monthlyPrice: 40,
    },
    {
      connectionId: 'c-flat-firm',
      accountId: 'e-firm',
      carrier: 'water',
      mode: 'flat-rate',
      monthlyPrice: 40,
    },
  ],
  meters: [{ meterId: 'm-1', connectionId: 'c-meter-house', lastReading: 0, lastReadAt: 0 }],
  rationing: [
    {
      ruleId: 'peak',
      carrier: 'water',
      priorityOrder: ['first', 'second'],
      publishedAt: 0,
    },
  ],
});

const law = (priority: readonly string[] = ['first', 'second']): UtilityNetworkLaw => ({
  version: 'utility-network-v1',
  terms: {
    ...terms(),
    rationing: [{ ruleId: 'peak', carrier: 'water', priorityOrder: [...priority], publishedAt: 0 }],
  },
  tariffs: [{ carrier: 'water', meteredUnitPrice: 2, flatMonthlyPrice: 40, outsideUnitPrice: 8 }],
  depreciationPerDay: 0.01,
  maintenanceRestore: 500,
  periodDays: 30,
});

const kinds: Record<string, NetworkCustomerKind> = {
  'c-meter-house': 'household',
  'c-flat-house': 'household',
  'c-flat-firm': 'enterprise',
};

const opened = () => {
  let ledger = emptyUtilityNetworkLedger(law(), kinds);
  for (const connectionId of Object.keys(kinds))
    ledger = applyUtilityNetworkFact(ledger, {
      type: 'NetworkConnectionOpened',
      connectionId,
      at: 0,
    });
  return ledger;
};

const demands = (requested: readonly number[]) =>
  [
    { connectionId: 'c-meter-house', requested: requested[0] ?? 0, priorityKey: 'second' },
    { connectionId: 'c-flat-house', requested: requested[1] ?? 0, priorityKey: 'first' },
    { connectionId: 'c-flat-firm', requested: requested[2] ?? 0, priorityKey: 'first' },
  ] as const;

describe('utility network law and condition', () => {
  test('the law refuses a flat price different from the published one', () => {
    expect(() =>
      emptyUtilityNetworkLedger(
        {
          ...law(),
          terms: {
            ...law().terms,
            connections: [
              {
                connectionId: 'c-bad',
                accountId: 'a',
                carrier: 'water',
                mode: 'flat-rate',
                monthlyPrice: 1,
              },
            ],
            meters: [],
          },
        },
        { 'c-bad': 'household' },
      ),
    ).toThrow('price-differs');
  });

  test('lazy condition gives one-shot and segmented reads the same value', () => {
    const ledger = opened();
    const asset = ledger.assets['asset-1']!;
    const once = assetConditionUnits(asset, 10 * DAY, ledger.law);
    assetConditionUnits(asset, 4 * DAY, ledger.law);
    const segmented = assetConditionUnits(asset, 10 * DAY, ledger.law);
    expect(segmented).toBe(once);
    expect(networkCapacityAt(ledger, 'water', 10 * DAY)).toBe(90);
  });

  test('maintenance restores condition and expansion adds capacity through a fact', () => {
    let ledger = opened();
    ledger = applyUtilityNetworkFact(ledger, {
      type: 'NetworkAssetChanged',
      assetId: 'asset-1',
      at: 2 * DAY,
      change: 'maintained',
      condition: 1_000,
      processId: 'p-maintenance',
    });
    expect(assetConditionUnits(ledger.assets['asset-1']!, 2 * DAY, ledger.law)).toBe(1_000);
    ledger = applyUtilityNetworkFact(ledger, {
      type: 'NetworkAssetChanged',
      assetId: 'asset-1',
      at: 2 * DAY,
      change: 'expanded',
      capacity: 150,
      connectionPoints: 6,
      processId: 'p-expansion',
    });
    expect(ledger.assets['asset-1']!.capacity).toBe(150);
    expect(ledger.assets['asset-1']!.connectionPoints).toBe(6);
  });
});

describe('utility network period physics', () => {
  test('within one period produced equals use plus loss; nothing is stored', () => {
    const plan = planNetworkPeriod(opened(), {
      carrier: 'water',
      periodStart: 0,
      periodEnd: DAY,
      localProduction: 100,
      outsideLimit: 50,
      demands: demands([20, 20, 20]),
    });
    expect(plan.mode).toBe('normal');
    expect(plan.used).toBe(60);
    expect(plan.loss).toBe(6);
    expect(plan.produced + plan.purchased).toBe(plan.used + plan.loss);
    expect(plan.produced).toBe(66);
    expect(plan.purchased).toBe(0);
  });

  test('a local shortfall is bought outside first, as a high-price boundary flow', () => {
    const plan = planNetworkPeriod(opened(), {
      carrier: 'water',
      periodStart: 0,
      periodEnd: DAY,
      localProduction: 0,
      outsideLimit: 50,
      demands: demands([10, 0, 0]),
    });
    expect(plan.purchased).toBe(11);
    expect(plan.outsideCost).toBe(88);
    expect(plan.produced + plan.purchased).toBe(plan.used + plan.loss);
  });

  test('a shortage is allocated only by the published priority rule', () => {
    const plan = planNetworkPeriod(opened(), {
      carrier: 'water',
      periodStart: 0,
      periodEnd: DAY,
      localProduction: 20,
      outsideLimit: 10,
      demands: demands([50, 50, 50]),
    });
    expect(plan.mode).toBe('priority');
    expect(plan.ruleId).toBe('peak');
    expect(plan.allocations.reduce((sum, entry) => sum + entry.allocated, 0)).toBe(27);
    const byId = Object.fromEntries(
      plan.allocations.map((entry) => [entry.connectionId, entry.allocated]),
    );
    expect(byId['c-meter-house']).toBe(0);
    expect((byId['c-flat-house'] ?? 0) + (byId['c-flat-firm'] ?? 0)).toBe(27);
  });

  test('a proportional peak rule spreads the cut over every connected account', () => {
    const plan = planNetworkPeriod(openedWith([]), {
      carrier: 'water',
      periodStart: 0,
      periodEnd: DAY,
      localProduction: 20,
      outsideLimit: 10,
      demands: demands([10, 20, 30]),
    });
    expect(plan.mode).toBe('proportional');
    const total = plan.allocations.reduce((sum, entry) => sum + entry.allocated, 0);
    expect(total).toBe(27);
    for (const allocation of plan.allocations)
      expect(allocation.allocated / allocation.requested).toBeLessThanOrEqual(1);
  });

  test('a shortage before the rule was public is refused, not guessed', () => {
    const ledger = openedWith(['first']);
    const late = {
      ...ledger,
      law: {
        ...ledger.law,
        terms: {
          ...ledger.law.terms,
          rationing: [
            { ruleId: 'late', carrier: 'water', priorityOrder: ['first'], publishedAt: 99 },
          ],
        },
      },
    };
    expect(() =>
      planNetworkPeriod(late, {
        carrier: 'water',
        periodStart: 0,
        periodEnd: DAY,
        localProduction: 0,
        outsideLimit: 1,
        demands: demands([10, 0, 0]),
      }),
    ).toThrow('rule-not-yet-public');
  });

  test('a committed period fact must balance', () => {
    const ledger = opened();
    expect(() =>
      applyUtilityNetworkFact(ledger, {
        type: 'NetworkPeriodSettled',
        carrier: 'water',
        periodStart: 0,
        periodEnd: DAY,
        produced: 10,
        purchased: 0,
        used: 8,
        loss: 1,
        outsideCost: 0,
      }),
    ).toThrow('period-not-conserved');
  });
});

function openedWith(priority: readonly string[]) {
  let ledger = emptyUtilityNetworkLedger(law(priority), kinds);
  for (const connectionId of Object.keys(kinds))
    ledger = applyUtilityNetworkFact(ledger, {
      type: 'NetworkConnectionOpened',
      connectionId,
      at: 0,
    });
  return ledger;
}
