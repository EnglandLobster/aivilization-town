import { describe, expect, test } from 'vitest';
import {
  assertDefinitionTransferSchedule,
  assertOutsidePortV3Terms,
  assertPortReferencePricePath,
  assertSectorTaxSchedule,
  definitionTransferAmount,
  portFreightPerUnit,
  portUnitPrice,
  sectorTaxDue,
  type DefinitionTransferSchedule,
  type OutsidePortV3Terms,
  type SectorTaxSchedule,
} from './index';

const path = {
  referencePrice: 100,
  meanReversion: 0.1,
  volatility: 0.05,
  min: 50,
  max: 200,
};

const port: OutsidePortV3Terms = {
  version: 'outside-port-v3',
  currency: 'CNY',
  portDistanceKm: 10,
  freightPerKgKm: 0.5,
  goods: [
    {
      commodity: 'grain',
      unitWeightKg: 2,
      path,
      importMarkup: 0.1,
      exportDiscount: 0.1,
      dailyImportDepth: 100,
      dailyExportDepth: 50,
    },
  ],
};

const transfers: DefinitionTransferSchedule = {
  version: 'definition-transfers-v1',
  currency: 'CNY',
  rules: [
    { ruleId: 'grant', kind: 'superior-grant', cadence: 'monthly', perCapita: 10, perOffice: 100 },
    { ruleId: 'remit', kind: 'remittance', cadence: 'monthly', fixedAmount: 50, householdId: 'h1' },
  ],
};

const tax: SectorTaxSchedule = {
  version: 'sector-tax-v1',
  currency: 'CNY',
  items: [{ industryTag: 'milling', rateBps: 300, threshold: 100 }],
};

describe('outside-port-v3 contract', () => {
  test('accepts the terms and prices both directions with freight', () => {
    expect(() => assertPortReferencePricePath(path)).not.toThrow();
    expect(() => assertOutsidePortV3Terms(port)).not.toThrow();
    expect(portFreightPerUnit(port, port.goods[0]!)).toBe(10);
    expect(portUnitPrice(port, port.goods[0]!, 'import', 100)).toBeCloseTo(120);
    expect(portUnitPrice(port, port.goods[0]!, 'export', 100)).toBeCloseTo(80);
    expect(portUnitPrice(port, port.goods[0]!, 'export', 1)).toBe(0);
  });

  test('refuses a path outside its own bounds and a duplicate good', () => {
    expect(() => assertPortReferencePricePath({ ...path, referencePrice: 10 })).toThrow(
      'invalid-port-path:reference-outside-bounds',
    );
    expect(() => assertPortReferencePricePath({ ...path, meanReversion: 2 })).toThrow(
      'invalid-port-path:mean-reversion',
    );
    expect(() => assertPortReferencePricePath({ ...path, min: 300 })).toThrow(
      'invalid-port-path:bounds',
    );
    expect(() =>
      assertOutsidePortV3Terms({ ...port, goods: [port.goods[0]!, port.goods[0]!] }),
    ).toThrow('invalid-port-terms:duplicate-good:grain');
    expect(() => assertOutsidePortV3Terms({ ...port, goods: [] })).toThrow(
      'invalid-port-terms:goods',
    );
    expect(() => assertOutsidePortV3Terms({ ...port, currency: '' })).toThrow(
      'invalid-port-terms:currency',
    );
    expect(() => assertOutsidePortV3Terms({ ...port, version: 'x' as never })).toThrow(
      'invalid-port-terms:version',
    );
    expect(() => assertOutsidePortV3Terms(null as never)).toThrow('invalid-port-terms:shape');
    expect(() =>
      assertOutsidePortV3Terms({
        ...port,
        goods: [{ ...port.goods[0]!, unitWeightKg: 0 }],
      }),
    ).toThrow('invalid-port-terms:invalid-port-good:unit-weight');
  });
});

describe('definition-transfers contract', () => {
  test('accepts a grant and a remittance and computes a period amount', () => {
    expect(() => assertDefinitionTransferSchedule(transfers)).not.toThrow();
    expect(definitionTransferAmount(transfers.rules[0]!, 10, 2)).toBe(300);
    expect(definitionTransferAmount(transfers.rules[1]!, 10, 2)).toBe(50);
  });

  test('refuses a remittance without a household, duplicates and a missing amount', () => {
    expect(() =>
      assertDefinitionTransferSchedule({
        ...transfers,
        rules: [{ ruleId: 'r', kind: 'remittance', cadence: 'monthly', fixedAmount: 1 }],
      }),
    ).toThrow('invalid-definition-transfers:invalid-definition-transfer:remittance-household');
    expect(() =>
      assertDefinitionTransferSchedule({
        ...transfers,
        rules: [transfers.rules[0]!, transfers.rules[0]!],
      }),
    ).toThrow('invalid-definition-transfers:duplicate-rule:grant');
    expect(() =>
      assertDefinitionTransferSchedule({
        ...transfers,
        rules: [{ ruleId: 'r', kind: 'superior-grant', cadence: 'monthly' }],
      }),
    ).toThrow('invalid-definition-transfer:no-amount');
    expect(() =>
      assertDefinitionTransferSchedule({
        ...transfers,
        rules: [
          {
            ruleId: 'r',
            kind: 'superior-grant',
            cadence: 'monthly',
            fixedAmount: -1,
          },
        ],
      }),
    ).toThrow('invalid-definition-transfer:fixedAmount');
    expect(() => assertDefinitionTransferSchedule({ ...transfers, currency: '' })).toThrow(
      'invalid-definition-transfers:currency',
    );
    expect(() => assertDefinitionTransferSchedule({ ...transfers, version: 'x' as never })).toThrow(
      'invalid-definition-transfers:version',
    );
    expect(() => assertDefinitionTransferSchedule(null as never)).toThrow(
      'invalid-definition-transfers:shape',
    );
    expect(() =>
      assertDefinitionTransferSchedule({
        ...transfers,
        rules: [
          {
            ruleId: 'r',
            kind: 'superior-grant',
            cadence: 'monthly',
            fixedAmount: 1,
            householdId: 'h',
          },
        ],
      }),
    ).toThrow('invalid-definition-transfer:grant-household');
    expect(() =>
      assertDefinitionTransferSchedule({
        ...transfers,
        rules: [{ ruleId: '', kind: 'superior-grant', cadence: 'monthly', fixedAmount: 1 }],
      }),
    ).toThrow('invalid-definition-transfer:rule');
  });
});

describe('sector-tax contract', () => {
  test('accepts a non-negative schedule and computes due above the threshold', () => {
    expect(() => assertSectorTaxSchedule(tax)).not.toThrow();
    expect(sectorTaxDue(tax.items[0]!, 50)).toBe(0);
    expect(sectorTaxDue(tax.items[0]!, 1_100)).toBe(30);
  });

  test('refuses a negative rate, duplicate tag and bad threshold', () => {
    expect(() =>
      assertSectorTaxSchedule({
        ...tax,
        items: [{ industryTag: 'milling', rateBps: -1, threshold: 0 }],
      }),
    ).toThrow('invalid-sector-tax:negative-rate');
    expect(() =>
      assertSectorTaxSchedule({
        ...tax,
        items: [tax.items[0]!, { ...tax.items[0]! }],
      }),
    ).toThrow('invalid-sector-taxes:duplicate-tag:milling');
    expect(() =>
      assertSectorTaxSchedule({
        ...tax,
        items: [{ industryTag: 'milling', rateBps: 1, threshold: -1 }],
      }),
    ).toThrow('invalid-sector-tax:threshold');
    expect(() =>
      assertSectorTaxSchedule({
        ...tax,
        items: [{ industryTag: 'milling', rateBps: 10_001, threshold: 0 }],
      }),
    ).toThrow('invalid-sector-tax:rate-range');
    expect(() => assertSectorTaxSchedule({ ...tax, currency: '' })).toThrow(
      'invalid-sector-taxes:currency',
    );
    expect(() => assertSectorTaxSchedule({ ...tax, version: 'x' as never })).toThrow(
      'invalid-sector-taxes:version',
    );
    expect(() => assertSectorTaxSchedule(null as never)).toThrow('invalid-sector-taxes:shape');
  });
});
