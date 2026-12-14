import { describe, expect, test } from 'vitest';
import type { DemandCall, DemandCallState, DemandOffer } from './demandCall';
import {
  decideAcceptDemandOffer,
  decideCancelDemandCall,
  decideDeclineDemandOffer,
  decideExpireDemandCall,
  decidePublishDemandCall,
  decideSubmitDemandOffer,
  decideWithdrawDemandOffer,
  effectiveDemandCallStatus,
} from './demandCallDecision';

const CALL: DemandCall = {
  version: 'demand-calls-v1',
  demandCallId: 'dc-1',
  publisherId: 'jia',
  requirement: {
    quantity: 3,
    constraints: [
      { dimensionId: 'strength', min: 0.7 },
      { dimensionId: 'durability', min: 0.75 },
    ],
    preferredDefinitionId: '砖',
  },
  quantity: 3,
  filledQuantity: 0,
  locationId: 'place-1',
  publishedAt: 100,
  deadline: 1_000,
  budget: { maxTotalCents: 150_000, maxUnitCents: 60_000 },
  acceptance: { kind: 'attribute-check' },
  status: 'open',
  revision: 1,
};

const EMPTY: DemandCallState = { calls: {}, offers: {} };

const OFFER = (overrides: Partial<DemandOffer> = {}): DemandOffer => ({
  version: 'demand-calls-v1',
  offerId: 'do-1',
  demandCallId: 'dc-1',
  supplierId: 'yi',
  quantity: 2,
  unitPriceCents: 50_000,
  totalCents: 100_000,
  deliverBy: 800,
  commitment: { kind: 'goods', definitionId: '砖' },
  createdAt: 200,
  status: 'open',
  ...overrides,
});

describe('demand-calls-v1 decisions', () => {
  test('publish validates identity, budget and deadline', () => {
    expect(decidePublishDemandCall({ state: EMPTY, call: CALL, now: 100 }).ok).toBe(true);
    expect(
      decidePublishDemandCall({ state: EMPTY, call: { ...CALL, deadline: 50 }, now: 100 }).ok,
    ).toBe(false);
    expect(
      decidePublishDemandCall({ state: EMPTY, call: { ...CALL, budget: {} }, now: 100 }).ok,
    ).toBe(false);
    const state: DemandCallState = { calls: { 'dc-1': CALL }, offers: {} };
    expect(
      decidePublishDemandCall({ state, call: { ...CALL, demandCallId: 'dc-2' }, now: 100 }).ok,
    ).toBe(true);
    expect(decidePublishDemandCall({ state, call: CALL, now: 100 }).ok).toBe(false);
  });

  test('offer must fit remaining quantity, deadline and budget', () => {
    const state: DemandCallState = { calls: { 'dc-1': CALL }, offers: {} };
    expect(decideSubmitDemandOffer({ state, offer: OFFER(), now: 200 }).ok).toBe(true);
    expect(
      decideSubmitDemandOffer({
        state,
        offer: OFFER({ quantity: 4, totalCents: 200_000 }),
        now: 200,
      }).ok,
    ).toBe(false);
    expect(
      decideSubmitDemandOffer({
        state,
        offer: OFFER({ unitPriceCents: 70_000, totalCents: 140_000 }),
        now: 200,
      }).ok,
    ).toBe(false);
    expect(
      decideSubmitDemandOffer({ state, offer: OFFER({ deliverBy: 1_200 }), now: 200 }).ok,
    ).toBe(false);
    expect(
      decideSubmitDemandOffer({ state, offer: OFFER({ supplierId: 'jia' }), now: 200 }).ok,
    ).toBe(false);
    expect(
      decideSubmitDemandOffer({
        state,
        offer: OFFER({
          commitment: { kind: 'service', effectKind: 'transform-state' },
        }),
        now: 200,
      }).ok,
    ).toBe(false);
  });

  test('accepting fills partially, never above demand or budget, and links the agreement', () => {
    const first = OFFER();
    const second = OFFER({
      offerId: 'do-2',
      supplierId: 'bing',
      quantity: 2,
      unitPriceCents: 50_000,
      totalCents: 100_000,
      createdAt: 210,
    });
    const state: DemandCallState = {
      calls: { 'dc-1': CALL },
      offers: { 'do-1': first, 'do-2': second },
    };
    const one = decideAcceptDemandOffer({
      state,
      offerId: 'do-1',
      now: 300,
      agreementId: 'A1',
      obligationIds: ['A1.1', 'A1.2'],
    });
    expect(one.ok).toBe(true);
    if (!one.ok) return;
    expect(one.acceptedQuantity).toBe(2);
    expect(one.acceptedTotalCents).toBe(100_000);
    expect(one.call.filledQuantity).toBe(2);
    expect(one.call.status).toBe('partially-filled');
    expect(one.offer.status).toBe('accepted');
    expect(one.offer.agreementId).toBe('A1');
    expect(one.offer.obligationIds).toEqual(['A1.1', 'A1.2']);

    const afterOne: DemandCallState = {
      calls: { 'dc-1': one.call },
      offers: { 'do-1': one.offer, 'do-2': second },
    };
    const two = decideAcceptDemandOffer({
      state: afterOne,
      offerId: 'do-2',
      now: 310,
      agreementId: 'A2',
      obligationIds: ['A2.1', 'A2.2'],
    });
    expect(two.ok).toBe(true);
    if (!two.ok) return;
    expect(two.acceptedQuantity).toBe(1);
    expect(two.acceptedTotalCents).toBe(50_000);
    expect(two.call.filledQuantity).toBe(3);
    expect(two.call.status).toBe('filled');

    const declined = decideDeclineDemandOffer({ state, offerId: 'do-1', now: 300 });
    expect(declined.ok && declined.offer.status).toBe('declined');
    const withdrawn = decideWithdrawDemandOffer({ state, offerId: 'do-1', now: 300 });
    expect(withdrawn.ok && withdrawn.offer.status).toBe('withdrawn');
    const cancelled = decideCancelDemandCall({ state, demandCallId: 'dc-1', now: 300 });
    expect(cancelled.ok && cancelled.call.status).toBe('cancelled');
    const expired = decideExpireDemandCall({ state, demandCallId: 'dc-1', now: 1_000 });
    expect(expired.ok && expired.call.status).toBe('expired');
    expect(effectiveDemandCallStatus(CALL, 1_000)).toBe('expired');
  });

  test('accepting after the deadline or over cumulative budget is refused', () => {
    const state: DemandCallState = { calls: { 'dc-1': CALL }, offers: { 'do-1': OFFER() } };
    expect(
      decideAcceptDemandOffer({
        state,
        offerId: 'do-1',
        now: 1_000,
        agreementId: 'A1',
        obligationIds: ['A1.1', 'A1.2'],
      }).ok,
    ).toBe(false);
    const tightCalls: DemandCallState = {
      calls: { 'dc-1': { ...CALL, quantity: 2, budget: { maxTotalCents: 90_000 } } },
      offers: {
        'do-1': {
          ...OFFER({ quantity: 1, unitPriceCents: 50_000, totalCents: 50_000 }),
          status: 'accepted',
          acceptedQuantity: 1,
          agreementId: 'A0',
          obligationIds: ['A0.1', 'A0.2'],
        },
        'do-2': OFFER({
          offerId: 'do-2',
          supplierId: 'bing',
          quantity: 1,
          unitPriceCents: 50_000,
          totalCents: 50_000,
          createdAt: 210,
        }),
      },
    };
    const overBudget = decideAcceptDemandOffer({
      state: tightCalls,
      offerId: 'do-2',
      now: 300,
      agreementId: 'A2',
      obligationIds: ['A2.1', 'A2.2'],
    });
    expect(overBudget.ok).toBe(false);
    if (!overBudget.ok) expect(overBudget.reason).toBe('demand-offer:total-above-budget');
  });
});
