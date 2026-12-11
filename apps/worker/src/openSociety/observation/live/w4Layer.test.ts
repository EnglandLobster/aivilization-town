/**
 * The `/ui/society` W4 panels (W4.F): money from committed state plus the published bank sheets,
 * fiscal from committed tax / revenue / district facts, brain cost from the operations ledger.
 * A figure the sources do not support is `null`; a town without W4 keys gets no layer at all.
 */
import { describe, expect, test } from 'vitest';
import type { ObservationFactV6 } from '@aivilization/observability';
import type { OpenSocietyManifest, OpenSocietyState } from '../../types';
import {
  brainCostPanelOfLines,
  buildW4FiscalPanel,
  buildW4Layer,
  buildW4MoneyPanel,
} from './w4Layer';

const state = { world: { moneySupply: 1_000 } } as unknown as OpenSocietyState;
const fact = (fields: Record<string, unknown>) => fields as unknown as ObservationFactV6;

describe('W4 money panel', () => {
  test('banks from their last published sheet; M1/M2 only when every bank published deposits', () => {
    const panel = buildW4MoneyPanel({
      state,
      currency: '元',
      reserves: 300,
      facts: [
        fact({ kind: 'bank-sheet', bankId: 'b', sheet: { reservesCents: 1 } }),
        fact({
          kind: 'bank-sheet',
          bankId: 'b',
          period: '2024-01',
          sheet: {
            reservesCents: 10_000,
            demandDepositsCents: 40_000,
            termDepositsCents: 10_000,
            equityCents: 5_000,
            riskWeightedAssetsCents: 50_000,
            windowBalanceCents: 0,
            insuredDepositsCents: 30_000,
          },
        }),
        fact({
          kind: 'bank-sheet',
          bankId: 'a',
          sheet: { reservesCents: 0, demandDepositsCents: 0, termDepositsCents: 0 },
        }),
        fact({ kind: 'bank-sheet', bankId: 'c' }), // no sheet: ignored
        fact({ kind: 'bank-sheet', sheet: { reservesCents: 1 } }), // no bank: ignored
        fact({ kind: 'trade' }), // not a W4 fact
      ],
    });
    expect(panel.banks.map((bank) => bank.bankId)).toEqual(['a', 'b']);
    expect(panel.banks[0]).toMatchObject({ reserveRatio: null, capitalRatio: null });
    expect(panel.banks[1]).toMatchObject({
      reserves: 100,
      demandDeposits: 400,
      termDeposits: 100,
      reserveRatio: 0.2,
      capitalRatio: 0.1,
      windowBalance: 0,
      insuredDeposits: 300,
      sheetPeriod: '2024-01',
    });
    expect(panel).toMatchObject({
      m0: 1_000,
      reserves: 300,
      currencyInCirculation: 700,
      m1: 1_100,
      m2: 1_200,
      multiplier: 1.2,
    });
  });

  test('without published deposits M1, M2 and the multiplier are unknown, never zero', () => {
    const none = buildW4MoneyPanel({ state, currency: '元', reserves: 0, facts: [] });
    expect(none).toMatchObject({ m1: null, m2: null, multiplier: null, banks: [] });
    const partial = buildW4MoneyPanel({
      state,
      currency: '元',
      reserves: 0,
      facts: [fact({ kind: 'bank-sheet', bankId: 'a', sheet: { demandDepositsCents: 100 } })],
    });
    expect(partial).toMatchObject({ m1: 1_001, m2: null, multiplier: null });
    expect(partial.banks[0]).toMatchObject({
      reserves: null,
      termDeposits: null,
      reserveRatio: null,
    });
    const empty = buildW4MoneyPanel({
      state: { world: { moneySupply: 0 } } as unknown as OpenSocietyState,
      currency: '元',
      reserves: 0,
      facts: [
        fact({
          kind: 'bank-sheet',
          bankId: 'a',
          sheet: { demandDepositsCents: 0, termDepositsCents: 0 },
        }),
      ],
    });
    expect(empty.multiplier).toBeNull();
  });
});

describe('W4 fiscal panel', () => {
  test('collected tax by month and base, arrears, the roll, district budgets', () => {
    const panel = buildW4FiscalPanel({
      currency: '元',
      facts: [
        fact({
          kind: 'tax',
          change: 'paid',
          period: '2024-02',
          base: 'property-holding',
          amount: 70,
        }),
        fact({
          kind: 'tax',
          change: 'withheld',
          period: '2024-02',
          base: 'property-holding',
          amount: 5,
        }),
        fact({ kind: 'tax', change: 'paid', period: '2024-01', amountCents: 1_234 }),
        fact({ kind: 'tax', change: 'paid' }), // no period: not a month line
        fact({ kind: 'tax', change: 'assessed', period: '2024-02', amount: 99 }),
        fact({ kind: 'tax', change: 'arrears', amount: 30 }),
        fact({ kind: 'tax', change: 'arrears' }),
        fact({ kind: 'fiscal-revenue', amount: 1_000 }),
        fact({ kind: 'fiscal-revenue', amount: 1_200 }),
        fact({ kind: 'district-office', districtId: 'cbd', change: 'appropriated', amount: 40 }),
        fact({ kind: 'district-office', districtId: 'cbd', change: 'budget', amount: 10 }),
        fact({ kind: 'district-office', districtId: 'west', change: 'appropriated', amount: 5 }),
        fact({ kind: 'district-office', change: 'appropriated', amount: 5 }),
        fact({ kind: 'district-office', districtId: 'west', change: 'bus-stop', amount: 9 }),
        fact({ kind: 'bank-liquidity', amount: 7 }),
      ],
    });
    expect(panel.months).toEqual([
      { period: '2024-01', total: 12.34, byBase: [{ base: 'unspecified', amount: 12.34 }] },
      { period: '2024-02', total: 75, byBase: [{ base: 'property-holding', amount: 75 }] },
    ]);
    expect(panel.arrears).toEqual({ count: 2, amount: 30 });
    expect(panel.trailingRevenue).toBe(1_200);
    expect(panel.districtBudgets).toEqual([
      { districtId: 'cbd', amount: 50 },
      { districtId: 'west', amount: 5 },
    ]);
    expect(buildW4FiscalPanel({ currency: '元', facts: [] }).trailingRevenue).toBeNull();
  });
});

describe('W4 layer and the brain-cost panel', () => {
  const manifest = (keys: readonly string[]) =>
    ({ enabledW4Features: keys }) as unknown as OpenSocietyManifest;

  test('only the panels a town enabled; none for a town without W4 keys', () => {
    let read = 0;
    const facts = () => {
      read += 1;
      return [];
    };
    const base = { state, currency: '元', reserves: 0, facts };
    expect(buildW4Layer({ ...base, manifest: manifest([]) })).toBeUndefined();
    expect(read).toBe(0);
    expect(
      Object.keys(buildW4Layer({ ...base, manifest: manifest(['tax-collection-v1']) })!),
    ).toEqual(['fiscal']);
    expect(
      Object.keys(buildW4Layer({ ...base, manifest: manifest(['local-commercial-bank-v1']) })!),
    ).toEqual(['money']);
    const brainCost = brainCostPanelOfLines([]);
    expect(
      Object.keys(
        buildW4Layer({ ...base, manifest: manifest(['heterogeneous-brain-v1']), brainCost })!,
      ),
    ).toEqual(['brainCost']);
    expect(
      Object.keys(
        buildW4Layer({
          ...base,
          manifest: { enabledW4Features: undefined } as unknown as OpenSocietyManifest,
          brainCost,
        })!,
      ),
    ).toEqual(['brainCost']);
  });

  test('the ledger lines fold into residents, wakes, tokens, tier moves and promotions', () => {
    const lines = [
      { kind: 'tier', residentId: 'r1', from: null, to: 'B', revision: 1 },
      { kind: 'tier', residentId: 'r1', from: 'B', to: 'A', revision: 2 },
      { kind: 'tier', residentId: 'r2', from: 'B', to: 'C', revision: 2 },
      { kind: 'tier', residentId: 'r3', from: 'C', to: 'C', revision: 2 },
      { residentId: 'r4', to: 'B', revision: 3 },
      { kind: 'tier', residentId: 'r5', to: 'A', basis: 'routing', revision: 3 },
      { kind: 'tier', residentId: 'r6', revision: 3 },
      { kind: 'wake', tier: 'A', routingId: 'cfg-1', promptTokens: 10, completionTokens: 2 },
      { kind: 'wake', tier: 'C', routingId: 'cfg-2' },
      { kind: 'wake', tier: 'Z' },
      { kind: 'wake' },
      { kind: 'promotion' },
      { kind: 'significant' },
      { kind: 'head', revision: 9 },
      { kind: 'head' },
      { kind: 'other' },
      { kind: 'tier', residentId: 'late', to: 'A', revision: 99 },
    ];
    const panel = brainCostPanelOfLines(lines, 50);
    expect(panel.routingIds).toEqual(['cfg-1', 'cfg-2']);
    expect(panel.byTier).toEqual([
      { tier: 'A', residents: 1, wakes: 1, promptTokens: 10, completionTokens: 2 },
      { tier: 'B', residents: 1, wakes: 0, promptTokens: 0, completionTokens: 0 },
      { tier: 'C', residents: 2, wakes: 1, promptTokens: 0, completionTokens: 0 },
    ]);
    expect(panel).toMatchObject({
      promotions: 1,
      upgrades: 1,
      downgrades: 1,
      significantEvents: 1,
      scannedThrough: 9,
    });
    expect(brainCostPanelOfLines(lines).scannedThrough).toBe(9);
    // A head beyond the read point is not counted: nothing is known scanned before it.
    expect(brainCostPanelOfLines(lines, 5).scannedThrough).toBe(0);
  });
});
