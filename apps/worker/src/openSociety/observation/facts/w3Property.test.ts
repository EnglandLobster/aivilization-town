import { describe, expect, test } from 'vitest';
import { OBSERVATION_FACT_KINDS_V5 } from '@aivilization/observability';
import { translateW3Fact } from './w3';
import { W3_PROPERTY_OBSERVED_EVENT_TYPES, translateW3PropertyFact } from './w3Property';

/** One committed-looking payload per block Ⅱ event type (values only; the translator decides nothing). */
const PAYLOADS: Readonly<Record<string, Record<string, unknown>>> = {
  CompositeInventionRegistered: {
    specification: { specificationId: 'composite:x', outputCommodity: 'good' },
    registrantId: 'r-1',
    reading: { outputQuantity: 2 },
  },
  CompositeInventionRefused: { specificationId: 'composite:y', ruleId: 'T11', registrantId: 'r-1' },
  CompositeProduced: {
    specificationId: 'composite:x',
    producerId: 'r-2',
    quantity: 2,
    outputValue: 9,
  },
  PatentGranted: { grant: { patentId: 'p', holderId: 'r-1', artifactId: 'composite:x', fee: 100 } },
  PatentExpired: { patentId: 'p', at: 9 },
  PatentLicensed: {
    license: { patentId: 'p', licensorId: 'r-1', licenseeId: 'r-2', feeKind: 'per-unit', fee: 2 },
  },
  PatentRoyaltyPaid: { patentId: 'p', units: 4, amount: 8 },
  PatentSuitFiled: { suit: { suitId: 's', patentId: 'p', holderId: 'r-1', defendantId: 'r-3' } },
  PatentSuitRuled: {
    suit: { suitId: 's', patentId: 'p', holderId: 'r-1', defendantId: 'r-3', award: 5 },
  },
  FormatTemplateRegistered: { template: { templateId: 't' }, registrantId: 'r-4' },
  FranchiseAgreed: {
    agreement: { agreementId: 'a', franchisorId: 'r-4', franchiseeId: 'r-5', franchiseFee: 10 },
  },
  FranchiseRoyaltyPaid: { agreementId: 'a', royalty: 3 },
  FranchiseSignPosted: { sign: { agreementId: 'a', franchiseeId: 'r-5', outletId: 'v' } },
  FranchiseSignWithdrawn: { signId: 'sign', at: 9 },
  DevelopmentPermitApplied: {
    permit: { permitId: 'pm', applicantId: 'r-1', parcelId: 'pc', status: 'applied' },
  },
  DevelopmentPermitDecided: {
    permit: { permitId: 'pm', applicantId: 'r-1', parcelId: 'pc', status: 'granted' },
  },
  ConstructionStarted: { processId: 'b', builderId: 'r-1', parcelId: 'pc' },
  ConstructionCompleted: {
    builderId: 'r-1',
    ledger: { processId: 'b', parcelId: 'pc', materialToBuiltByCommodity: { good: 3 } },
  },
  LandGranted: {
    grant: { granteeId: 'r-1', parcelId: 'pc', method: 'judicial-auction', price: 9 },
    parcel: { districtId: 'd' },
  },
  PropertyRegistered: {
    record: { holderId: 'r-1', propertyId: 'pr', parcelId: 'pc', rightKind: 'use-right' },
  },
  PropertyTransferred: {
    transfer: { propertyId: 'pr', buyerId: 'r-2', sellerId: 'r-1', price: 9 },
  },
  PropertyLienRegistered: {
    propertyId: 'pr',
    holderId: 'r-3',
    lienId: 'l',
    kind: 'mortgage',
    amount: 5,
  },
  PropertyLienReleased: {
    propertyId: 'pr',
    holderId: 'r-3',
    lienId: 'l',
    kind: 'mortgage',
    amount: 5,
  },
  MortgageIssued: {
    terms: {
      borrowerId: 'r-2',
      lenderId: 'r-3',
      mortgageId: 'm',
      collateralId: 'pr',
      principal: 5,
    },
  },
  MortgageInstallmentPaid: {
    installment: { mortgageId: 'm', index: 0, principal: 1, interest: 0.1 },
  },
  MortgageDefaulted: { mortgageId: 'm', at: 9 },
  MortgageEnforced: { mortgageId: 'm', auctionId: 'auc', at: 9 },
};

describe('block Ⅱ observation translator (observation-facts-v5)', () => {
  test('every block Ⅱ event type yields at least one neutral v5 fact; nothing is untranslated', () => {
    expect(Object.keys(PAYLOADS).sort()).toEqual([...W3_PROPERTY_OBSERVED_EVENT_TYPES].sort());
    for (const type of W3_PROPERTY_OBSERVED_EVENT_TYPES) {
      const result = translateW3Fact({ type, payload: PAYLOADS[type]!, at: 9, eventIndex: 0 });
      expect(result?.recognized, type).toBe(true);
      expect(result?.untranslated, type).toBeUndefined();
      expect(result?.facts.length, type).toBeGreaterThan(0);
      for (const fact of result?.facts ?? [])
        expect(OBSERVATION_FACT_KINDS_V5 as readonly string[]).toContain(fact.kind);
    }
  });

  test('another block’s event is not recognized here', () => {
    expect(
      translateW3PropertyFact({ type: 'CustodyOpened', payload: {}, at: 0, eventIndex: 0 }),
    ).toEqual({
      recognized: false,
      facts: [],
    });
  });
});
