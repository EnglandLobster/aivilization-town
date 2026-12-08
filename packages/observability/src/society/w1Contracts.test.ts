import { describe, expect, test } from 'vitest';
import {
  DEFINITION_AUDIT_V2_BLOCKING_RULE_IDS,
  DEFINITION_AUDIT_V2_RULE_IDS,
  ENTERPRISE_PNL_CONVENTION,
  ENTERPRISE_PNL_VERSION,
  HOUSEHOLD_LEDGER_CATEGORIES,
  HOUSEHOLD_LEDGER_CONVENTION,
  HOUSEHOLD_LEDGER_VERSION,
  OBSERVATION_FACTS_VERSION,
  OBSERVATION_FACTS_VERSION_V2,
  OBSERVATION_FACT_KINDS_V2,
  isDefinitionAuditV2RuleId,
  isObservationFactStreamV2,
  parseEnterprisePnlView,
  parseHouseholdLedgerView,
  parseObservationFactStreamV2,
  type ObservationFactV2,
} from './index';

const SOURCE = {
  simulationId: 'county-fixture',
  seed: 'seed-1',
  manifestDigest: 'a'.repeat(64),
  definitionId: 'county-town-2024-v1',
  definitionDigest: 'b'.repeat(64),
};

const base = (index: number) => ({
  factId: `fact-${index}`,
  simulationTime: 1_000 + index,
  origin: { commit: index, eventIndex: 0, eventType: 'ExampleEvent' },
});

const stream = (contract: string, facts: ObservationFactV2[]) => ({
  contract,
  source: SOURCE,
  window: { from: 0, to: 10_000 },
  facts,
  untranslated: { total: 0, byEventType: {} },
});

const W1_FACTS: ObservationFactV2[] = [
  { ...base(1), kind: 'process-output', processId: 'mill', actorId: 'r1', outputs: { flour: 2 } },
  { ...base(2), kind: 'spoilage', commodity: 'flour', quantity: 1, batchId: 'b1' },
  {
    ...base(3),
    kind: 'standing-order',
    orderId: 'o1',
    buyerId: 'r1',
    sellerId: 'shop',
    change: 'stopped',
    reason: 'out-of-stock',
  },
  { ...base(4), kind: 'lease', leaseId: 'l1', parcelId: 'p1', change: 'signed' },
  {
    ...base(5),
    kind: 'pledge',
    pledgeId: 'pl1',
    assetId: 'b1',
    assetKind: 'durable-batch',
    debtorId: 'r1',
    lenderId: 'bank',
    change: 'registered',
  },
  {
    ...base(6),
    kind: 'default-transfer',
    contractId: 'c1',
    pledgeId: 'pl1',
    assetId: 'b1',
    fromId: 'r1',
    toId: 'bank',
  },
  {
    ...base(7),
    kind: 'port-trade-v3',
    commodity: 'flour',
    direction: 'import',
    quantity: 1,
    referencePrice: 10,
    unitPrice: 12,
    freight: 1,
    total: 12,
    insideTown: false,
  },
  {
    ...base(8),
    kind: 'transfer-posting',
    ruleId: 'grant',
    transferKind: 'superior-grant',
    period: '2026-12',
    amount: 100,
    accountId: 'treasury',
  },
  { ...base(9), kind: 'report-period', period: '2026-12', from: 0, to: 1_000 },
];

describe('observation-facts-v2', () => {
  test('accepts every W1 family and still reads a v1 stream', () => {
    expect(() =>
      parseObservationFactStreamV2(stream(OBSERVATION_FACTS_VERSION_V2, W1_FACTS)),
    ).not.toThrow();
    expect(OBSERVATION_FACT_KINDS_V2).toContain('process-output');
    const v1 = stream(OBSERVATION_FACTS_VERSION, [
      {
        ...base(1),
        kind: 'trade',
        buyer: { sector: 'household', id: 'r1' },
        seller: { sector: 'outside' },
        commodity: 'flour',
        quantity: 1,
        total: 10,
        currency: 'CNY',
        insideTown: false,
      },
    ]);
    expect(parseObservationFactStreamV2(v1).contract).toBe(OBSERVATION_FACTS_VERSION);
    expect(isObservationFactStreamV2(W1_FACTS)).toBe(false);
  });

  test('refuses a wrong contract, an out-of-order fact and an undeclared inside-town port trade', () => {
    expect(() => parseObservationFactStreamV2(stream('observation-facts-v0', W1_FACTS))).toThrow(
      'invalid-contract:observation-facts.contract',
    );
    const unordered = [...W1_FACTS].reverse();
    expect(() =>
      parseObservationFactStreamV2(stream(OBSERVATION_FACTS_VERSION_V2, unordered)),
    ).toThrow('out-of-order');
    expect(() =>
      parseObservationFactStreamV2(
        stream(OBSERVATION_FACTS_VERSION_V2, [
          {
            ...base(1),
            kind: 'port-trade-v3',
            commodity: 'x',
            direction: 'import',
            quantity: 1,
            referencePrice: 1,
            unitPrice: 1,
            freight: 0,
            total: 1,
            insideTown: true as never,
          },
        ]),
      ),
    ).toThrow('insideTown');
    expect(() =>
      parseObservationFactStreamV2(
        stream(OBSERVATION_FACTS_VERSION_V2, [
          { ...base(1), kind: 'process-output', processId: 'p', actorId: 'r', outputs: { x: -1 } },
        ]),
      ),
    ).toThrow('expected-non-negative-number');
    expect(() =>
      parseObservationFactStreamV2(
        stream(OBSERVATION_FACTS_VERSION_V2, [
          { ...base(1), kind: 'process-output', processId: 'p', actorId: 'r', outputs: { '': 1 } },
        ]),
      ),
    ).toThrow('expected-non-empty-good');
    expect(() =>
      parseObservationFactStreamV2({
        ...stream(OBSERVATION_FACTS_VERSION_V2, []),
        untranslated: { total: 2, byEventType: { X: 1 } },
      }),
    ).toThrow('total-does-not-add-up');
  });
});

describe('enterprise-pnl-v1 and household-ledger-v1 shapes', () => {
  test('accepts a statement and a household ledger', () => {
    expect(
      parseEnterprisePnlView({
        contract: ENTERPRISE_PNL_VERSION,
        convention: ENTERPRISE_PNL_CONVENTION,
        enterpriseId: 'e1',
        from: 0,
        to: 10,
        currency: 'CNY',
        revenue: 100,
        inputCost: [{ commodity: 'flour', amount: 20 }],
        wages: 10,
        rent: 5,
        interest: 1,
        tax: 2,
        toolWear: 1,
        spoilage: 1,
        net: 60,
      }).net,
    ).toBe(60);
    expect(
      parseHouseholdLedgerView({
        contract: HOUSEHOLD_LEDGER_VERSION,
        convention: HOUSEHOLD_LEDGER_CONVENTION,
        householdId: 'h1',
        from: 0,
        to: 10,
        currency: 'CNY',
        income: [{ category: 'wages', amount: 100 }],
        expense: [{ category: 'rent', amount: 20, counterpartyId: 'town' }],
        net: 80,
      }).net,
    ).toBe(80);
    expect(HOUSEHOLD_LEDGER_CATEGORIES).toContain('remittance');
  });

  test('refuses a wrong convention, unknown category and bad period', () => {
    expect(() =>
      parseEnterprisePnlView({
        contract: ENTERPRISE_PNL_VERSION,
        convention: 'x',
        enterpriseId: 'e1',
        from: 0,
        to: 1,
        currency: 'CNY',
        revenue: 1,
        inputCost: [],
        wages: 0,
        rent: 0,
        interest: 0,
        tax: 0,
        toolWear: 0,
        spoilage: 0,
        net: 1,
      }),
    ).toThrow('enterprise-pnl.convention');
    expect(() =>
      parseEnterprisePnlView({ contract: ENTERPRISE_PNL_VERSION, from: 1, to: 0 }),
    ).toThrow();
    expect(() =>
      parseHouseholdLedgerView({
        contract: HOUSEHOLD_LEDGER_VERSION,
        convention: HOUSEHOLD_LEDGER_CONVENTION,
        householdId: 'h1',
        from: 0,
        to: 10,
        currency: 'CNY',
        income: [{ category: 'gift', amount: 1 }],
        expense: [],
        net: 1,
      }),
    ).toThrow('category:unknown:gift');
    expect(() =>
      parseHouseholdLedgerView({
        contract: HOUSEHOLD_LEDGER_VERSION,
        convention: 'x',
        householdId: 'h1',
        from: 0,
        to: 1,
        currency: 'CNY',
        income: [],
        expense: [],
        net: 0,
      }),
    ).toThrow('household-ledger.convention');
  });
});

describe('definition-audit-v2 rule ids', () => {
  test('freezes the quantity-path and every-good-has-outlet rules', () => {
    expect(DEFINITION_AUDIT_V2_RULE_IDS).toContain('quantity-path-no-arbitrage');
    expect(DEFINITION_AUDIT_V2_RULE_IDS).toContain('every-good-has-outlet');
    expect(DEFINITION_AUDIT_V2_BLOCKING_RULE_IDS).toContain('opening-balance-sheet-balanced');
    expect(isDefinitionAuditV2RuleId('freight-accounted')).toBe(true);
    expect(isDefinitionAuditV2RuleId('unknown')).toBe(false);
  });
});
