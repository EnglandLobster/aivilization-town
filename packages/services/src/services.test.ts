import { describe, expect, test } from 'vitest';
import {
  assertServiceEffect,
  assertServiceOffer,
  assertServiceOrder,
  type ServiceOrder,
} from './index';

const BUILD_EFFECT = {
  kind: 'transform-state',
  target: { kind: 'parcel', id: 'parcel-1' },
  change: {
    kind: 'build',
    specId: 'brick-house',
    floorAreaSqm: 80,
    use: 'residential',
  },
  inputs: [
    {
      quantity: 10,
      constraints: [{ dimensionId: 'strength', min: 0.5 }],
    },
  ],
} as const;

const ORDER: ServiceOrder = {
  version: 'service-orders-v1',
  orderId: 'so-1',
  customerId: 'jia',
  providerId: 'bing',
  effect: BUILD_EFFECT,
  priceTerms: { priceCents: 100_000, settlement: 'on-completion' },
  deadline: 200,
  status: 'open',
  createdAt: 10,
  revision: 1,
};

describe('services S0 contracts', () => {
  test('the four service effects share one envelope and validate structurally', () => {
    expect(() => assertServiceEffect(BUILD_EFFECT)).not.toThrow();
    expect(() =>
      assertServiceEffect({
        kind: 'relocate',
        item: {
          quantity: 2,
          requirement: { quantity: 2, constraints: [{ dimensionId: 'strength', min: 0.5 }] },
        },
        fromLocationId: 'a',
        toLocationId: 'b',
        recipientId: 'bing',
      }),
    ).not.toThrow();
    expect(() =>
      assertServiceEffect({
        kind: 'use-right',
        asset: { kind: 'equipment', id: 'tool-1' },
        from: 10,
        to: 20,
        recurrence: { kind: 'recurring', startMinuteOfDay: 540, endMinuteOfDay: 1080 },
      }),
    ).not.toThrow();
    expect(() =>
      assertServiceEffect({
        kind: 'knowledge-access',
        artifact: { kind: 'product-definition', id: 'pd:1' },
        mode: 'class',
        sessions: 2,
        sessionDurationMs: 3_600_000,
      }),
    ).not.toThrow();
    expect(() =>
      assertServiceEffect({
        kind: 'knowledge-access',
        artifact: { kind: 'artifact', id: 'a1' },
        mode: 'class',
      }),
    ).toThrow(/sessions/u);
    expect(() =>
      assertServiceEffect({
        kind: 'use-right',
        asset: { kind: 'space', id: 'room-1' },
        from: 10,
        to: 20,
        recurrence: {
          kind: 'recurring',
          startMinuteOfDay: 600,
          endMinuteOfDay: 600,
        },
      }),
    ).toThrow(/recurrence-window/u);
  });

  test('orders and offers validate identities, terms and evidence fields', () => {
    expect(() => assertServiceOrder(ORDER)).not.toThrow();
    expect(() =>
      assertServiceOffer({
        version: 'service-orders-v1',
        offerId: 'offer-1',
        providerId: 'bing',
        effect: BUILD_EFFECT,
        priceCents: 100_000,
        active: true,
        createdAt: 5,
      }),
    ).not.toThrow();
    expect(() =>
      assertServiceOrder({
        ...ORDER,
        status: 'open',
        priceTerms: { ...ORDER.priceTerms, dueAt: 0 },
      }),
    ).toThrow(/invalid-service-order:due/u);
    expect(() =>
      assertServiceOrder({
        ...ORDER,
        effect: { ...BUILD_EFFECT, target: { kind: 'parcel', id: '' } } as never,
      }),
    ).toThrow(/invalid-service-effect/u);
  });
});
