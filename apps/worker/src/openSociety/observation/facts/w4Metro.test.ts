import { describe, expect, test } from 'vitest';
import { W4_METRO_EVENT_TYPES } from '@aivilization/world';
import { parseObservationFactStreamV6 } from '@aivilization/observability';
import {
  isW4MetroObservedType,
  translateW4MetroFact,
  W4_METRO_OBSERVED_EVENT_TYPES,
} from './w4Metro';

/** One well-formed payload per metro type (the shapes the handlers commit). */
const SAMPLES: Readonly<Record<string, Record<string, unknown>>> = {
  TaxAssessed: {
    assessment: {
      assessmentId: 'a-1',
      taxpayerId: 'e-1',
      base: 'property-holding',
      period: '2024-02',
      amount: 728,
    },
    at: 0,
  },
  TaxPaid: {
    assessmentId: 'a-1',
    taxpayerId: 'e-1',
    base: 'property-holding',
    period: '2024-02',
    amount: 728,
    collection: 'withheld',
    revenuePeriod: '2024-02',
    at: 0,
  },
  TaxArrearsRecorded: {
    assessmentId: 'a-1',
    taxpayerId: 'e-1',
    base: 'property-holding',
    amount: 420,
    outstanding: 120,
    at: 0,
  },
  FiscalRevenueRolled: {
    period: '2024-01',
    revenueByBase: {},
    trailingRevenue: 10.5,
    coveredMonths: 1,
    at: 0,
  },
  ServiceReferralIssued: {
    referralId: 'ref-1',
    residentId: 'r-1',
    fromTierId: 'care-clinic',
    toTierId: 'care-hospital',
    issuedBy: 'r-2',
    placeId: 'p-1',
    at: 0,
  },
  ServiceAdmitted: {
    episode: { episodeId: 'ep-1', residentId: 'r-1', tierId: 'care-hospital', emergency: true },
    staffId: 'r-2',
    placeId: 'p-2',
    consumables: [],
    transaction: { entries: [{ amount: -300 }, { amount: 300 }] },
    at: 0,
  },
  ServiceDischarged: { episodeId: 'ep-1', residentId: 'r-1', tierId: 'care-hospital', at: 0 },
  SchoolEnrolled: {
    enrollment: { enrollmentId: 'en-1', residentId: 'r-1', tierId: 'school-primary' },
    placeId: 'p-3',
    at: 0,
  },
  SchoolLevelCompleted: {
    enrollmentId: 'en-1',
    residentId: 'r-1',
    tierId: 'school-primary',
    at: 0,
  },
  BranchOpened: { branch: { branchId: 'b-1', enterpriseId: 'e-1', placeId: 'p-4' }, at: 0 },
  BranchClosed: { enterpriseId: 'e-1', branchId: 'b-1', at: 0 },
  BranchManagerAssigned: {
    enterpriseId: 'e-1',
    branchId: 'b-1',
    managerId: 'r-3',
    grantId: 'g',
    at: 0,
  },
  BranchTransferDispatched: {
    transferId: 't-1',
    enterpriseId: 'e-1',
    fromBranchId: 'b-1',
    toBranchId: 'b-2',
    lines: [{ commodity: 'x', quantity: 1 }],
    arrivesAt: 1,
    at: 0,
  },
  BranchTransferReceived: {
    transferId: 't-1',
    enterpriseId: 'e-1',
    toBranchId: 'b-2',
    lines: [],
    at: 1,
  },
  DistrictBudgetAppropriated: {
    officeId: 'o-1',
    districtId: 'd-1',
    period: '2024-02',
    amount: 4_000,
    at: 0,
  },
  DistrictActRecorded: {
    officeId: 'o-1',
    districtId: 'd-1',
    act: 'bus-stop',
    actorId: 'r-4',
    subjectId: 'p-5',
    detail: 'free text stays private',
    cost: 500,
    at: 0,
  },
};

describe('W4 block Ⅱ v6 translator (block-owned pin)', () => {
  test('observes exactly its own 16-type family', () => {
    expect([...W4_METRO_OBSERVED_EVENT_TYPES]).toEqual([...W4_METRO_EVENT_TYPES]);
    for (const type of ['TradeExecuted', 'BankChartered', 'IncomeTaxCharged'])
      expect(isW4MetroObservedType(type)).toBe(false);
  });

  test('every type translates to one valid v6 fact; free text and stock lines stay private', () => {
    const facts = W4_METRO_EVENT_TYPES.flatMap((type, eventIndex) => {
      const result = translateW4MetroFact({ type, payload: SAMPLES[type]!, at: 0, eventIndex });
      expect(result?.recognized, type).toBe(true);
      expect(result?.untranslated, type).toBeUndefined();
      expect(result?.facts, type).toHaveLength(1);
      return result!.facts.map((fact, index) => ({
        ...fact,
        factId: `f-${eventIndex}-${index}`,
        simulationTime: 0,
        origin: { commit: 1, ...fact.origin },
      }));
    });
    const stream = parseObservationFactStreamV6({
      contract: 'observation-facts-v6',
      source: { simulationId: 's', seed: 'seed', manifestDigest: 'digest' },
      window: { from: 0, to: 1 },
      facts,
      untranslated: { total: 0, byEventType: {} },
    });
    expect(stream.facts).toHaveLength(16);
    const text = JSON.stringify(stream);
    expect(text).not.toContain('free text stays private');
    expect(text).not.toContain('"lines"');
    const tax = facts.find((fact) => fact.origin.eventType === 'TaxArrearsRecorded')!;
    expect(tax).toMatchObject({ kind: 'tax', change: 'arrears', amount: 120, amountCents: 12_000 });
    const admitted = facts.find((fact) => fact.origin.eventType === 'ServiceAdmitted')!;
    expect(admitted).toMatchObject({ change: 'admitted-emergency', amount: 300 });
  });

  test('a malformed payload is reported untranslated, never thrown', () => {
    for (const type of W4_METRO_EVENT_TYPES) {
      for (const payload of [{}, { assessment: 3, episode: null, branch: [] }]) {
        const result = translateW4MetroFact({ type, payload, at: 0, eventIndex: 0 });
        expect(result?.recognized, type).toBe(true);
        expect(result?.untranslated, type).toBe(true);
      }
    }
  });
});
