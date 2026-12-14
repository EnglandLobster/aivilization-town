import { describe, expect, test } from 'vitest';
import {
  assertDemandCall,
  assertDemandCallState,
  assertDemandOffer,
  type DemandCall,
  type DemandOffer,
} from './demandCall';

const CALL: DemandCall = {
  version: 'demand-calls-v1',
  demandCallId: 'dc-1',
  publisherId: 'jia',
  requirement: {
    quantity: 2,
    constraints: [{ dimensionId: 'strength', min: 0.7 }],
    preferredDefinitionId: 'seed:brick',
  },
  quantity: 2,
  filledQuantity: 0,
  locationId: 'place-1',
  publishedAt: 10,
  deadline: 100,
  budget: { maxTotalCents: 80_000, maxUnitCents: 40_000 },
  acceptance: { kind: 'attribute-check' },
  status: 'open',
  revision: 1,
};

const OFFER: DemandOffer = {
  version: 'demand-calls-v1',
  offerId: 'do-1',
  demandCallId: 'dc-1',
  supplierId: 'yi',
  quantity: 2,
  unitPriceCents: 30_000,
  totalCents: 60_000,
  deliverBy: 80,
  commitment: { kind: 'goods', definitionId: 'pd:test' },
  createdAt: 20,
  status: 'open',
};

describe('commerce demand-call S0 contract', () => {
  test('a structured call validates and rejects overfill or invalid status', () => {
    expect(() => assertDemandCall(CALL)).not.toThrow();
    expect(() => assertDemandCall({ ...CALL, filledQuantity: 3 })).toThrow(/filled-quantity/u);
    expect(() => assertDemandCall({ ...CALL, status: 'unknown' as never })).toThrow(/status/u);
    expect(() => assertDemandCall({ ...CALL, deadline: 5 })).toThrow(/times/u);
  });

  test('offers carry a commitment and consistent totals; state keys match identities', () => {
    expect(() => assertDemandOffer(OFFER)).not.toThrow();
    expect(() => assertDemandOffer({ ...OFFER, totalCents: 1 })).toThrow(/total-mismatch/u);
    expect(() =>
      assertDemandOffer({
        ...OFFER,
        commitment: { kind: 'service', effectKind: 'transform-state' },
      }),
    ).not.toThrow();
    expect(() =>
      assertDemandCallState({
        calls: { 'dc-1': CALL },
        offers: { 'do-1': OFFER },
      }),
    ).not.toThrow();
    expect(() =>
      assertDemandCallState({
        calls: { 'wrong-key': CALL },
        offers: {},
      }),
    ).toThrow(/call-key/u);
  });
});
