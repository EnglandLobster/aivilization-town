import { describe, expect, test } from 'vitest';
import { DEFINITION_AUDIT_V3_RULE_TAGS, isDefinitionAuditV3RuleId } from './definitionAuditV3';
import { parseObservationFactStreamV3, type ObservationFactStreamV3 } from './observationFactsV3';

const stream = (): ObservationFactStreamV3 => ({
  contract: 'observation-facts-v3',
  source: {
    simulationId: 'w2a-county-fixture',
    seed: 'seed-1',
    manifestDigest: '1'.repeat(64),
    definitionId: 'county-town-2024-v2',
    definitionDigest: '2'.repeat(64),
  },
  window: { from: 0, to: 100 },
  facts: [
    {
      factId: 'fact-001',
      simulationTime: 1,
      origin: { commit: 1, eventIndex: 0, eventType: 'AttributeRevealed' },
      kind: 'attribute-reveal',
      commodity: 'noodles',
      batchId: 'batch-1',
      timing: 'on-inspection',
      revealedToId: 'r-customer',
    },
    {
      factId: 'fact-002',
      simulationTime: 2,
      origin: { commit: 2, eventIndex: 0, eventType: 'BuiltStockRenovated' },
      kind: 'built-stock',
      buildingId: 'b-noodle',
      parcelId: 'parcel-1',
      change: 'renovated',
      condition: 0.98,
    },
    {
      factId: 'fact-003',
      simulationTime: 3,
      origin: { commit: 3, eventIndex: 0, eventType: 'ResidentBorn' },
      kind: 'life-course',
      residentId: 'r-baby',
      change: 'born',
    },
    {
      factId: 'fact-004',
      simulationTime: 4,
      origin: { commit: 4, eventIndex: 0, eventType: 'CharterGrantIssued' },
      kind: 'charter',
      subjectId: 'e-noodle',
      grantId: 'g-1',
      change: 'granted',
      source: 'charter-grant',
    },
    {
      factId: 'fact-005',
      simulationTime: 5,
      origin: { commit: 5, eventIndex: 0, eventType: 'NetworkUsageBilled' },
      kind: 'network',
      connectionId: 'conn-1',
      change: 'billed',
      quantity: 3,
      amount: 12,
    },
    {
      factId: 'fact-006',
      simulationTime: 6,
      origin: { commit: 6, eventIndex: 0, eventType: 'EnvironmentFieldSettled' },
      kind: 'environment-field',
      locationId: 'near-market',
      fieldKind: 'noise',
      reading: 2,
    },
    {
      factId: 'fact-007',
      simulationTime: 7,
      origin: { commit: 7, eventIndex: 0, eventType: 'VisitorArrived' },
      kind: 'visitor',
      visitorId: 'v-1',
      change: 'arrived',
      walletId: 'wallet-v-1',
    },
    {
      factId: 'fact-008',
      simulationTime: 8,
      origin: { commit: 8, eventIndex: 0, eventType: 'InterruptBatchDelivered' },
      kind: 'interrupt',
      residentId: 'r-sleeper',
      change: 'batched',
      messageCount: 3,
    },
  ],
  untranslated: { total: 0, byEventType: {} },
});

describe('observation facts v3 contract', () => {
  test('accepts every W2a fact family in order', () => {
    expect(() => parseObservationFactStreamV3(stream())).not.toThrow();
  });

  test('rejects a v2 contract, out-of-order facts and unknown kinds', () => {
    expect(() =>
      parseObservationFactStreamV3({ ...stream(), contract: 'observation-facts-v2' }),
    ).toThrow('contract');
    const facts = [...stream().facts];
    const [first, second] = [facts[0]!, facts[1]!];
    expect(() => parseObservationFactStreamV3({ ...stream(), facts: [second, first] })).toThrow(
      'not-ordered',
    );
    expect(() =>
      parseObservationFactStreamV3({
        ...stream(),
        facts: [{ ...first, kind: 'made-up' }],
      }),
    ).toThrow('kind');
    expect(() =>
      parseObservationFactStreamV3({
        ...stream(),
        untranslated: { total: 2, byEventType: {} },
      }),
    ).toThrow('total-does-not-add-up');
  });
});

describe('definition audit v3 vocabulary', () => {
  test('names the T1–T4 and T10 checks', () => {
    expect(DEFINITION_AUDIT_V3_RULE_TAGS).toEqual(['T1', 'T2', 'T3', 'T4', 'T10']);
    expect(isDefinitionAuditV3RuleId('law-no-arbitrage')).toBe(true);
    expect(isDefinitionAuditV3RuleId('T1')).toBe(false);
  });
});
