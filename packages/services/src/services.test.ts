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

describe('services S5 decisions and use-right calendar', () => {
  test('the closed state machine enforces parties, transitions and evidence', async () => {
    const { decideServiceOrderTransition } = await import('./decision');
    const accepted = {
      ...ORDER,
      orderId: 'so-sm',
      status: 'accepted' as const,
      acceptedAt: 10,
    };
    const started = decideServiceOrderTransition({
      order: accepted,
      transition: 'start',
      actorId: 'bing',
      at: 20,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.order.status).toBe('in-progress');
    expect(started.order.revision).toBe(2);
    const wrongActor = decideServiceOrderTransition({
      order: started.order,
      transition: 'fulfill',
      actorId: 'jia',
      at: 30,
      evidenceFactId: 'fact-1',
    });
    expect(wrongActor.ok).toBe(false);
    const noEvidence = decideServiceOrderTransition({
      order: started.order,
      transition: 'fulfill',
      actorId: 'bing',
      at: 30,
    });
    expect(noEvidence.ok).toBe(false);
    const fulfilled = decideServiceOrderTransition({
      order: started.order,
      transition: 'fulfill',
      actorId: 'bing',
      at: 30,
      evidenceFactId: 'fact-1',
    });
    expect(fulfilled.ok).toBe(true);
    if (!fulfilled.ok) return;
    expect(fulfilled.order.acceptanceEvidenceFactId).toBe('fact-1');
    const confirmed = decideServiceOrderTransition({
      order: fulfilled.order,
      transition: 'confirm',
      actorId: 'jia',
      at: 40,
    });
    expect(confirmed.ok && confirmed.order.status === 'confirmed').toBe(true);
    const expired = decideServiceOrderTransition({
      order: { ...accepted, deadline: 50 },
      transition: 'expire',
      actorId: 'system',
      at: 49,
    });
    expect(expired.ok).toBe(false);
    const expiredAtDeadline = decideServiceOrderTransition({
      order: { ...accepted, deadline: 50 },
      transition: 'expire',
      actorId: 'system',
      at: 50,
    });
    expect(expiredAtDeadline.ok && expiredAtDeadline.order.status === 'expired').toBe(true);
  });

  test('use rights are exclusive per asset and cover only their window', async () => {
    const { activeUseRightFor, conflictingUseRight, useRightCoversInstant } =
      await import('./decision');
    const grant = {
      grantId: 'g1',
      orderId: 'so-1',
      asset: { kind: 'equipment' as const, id: 'firm-1' },
      customerId: 'jia',
      providerId: 'bing',
      from: 100,
      to: 200,
      grantedAt: 100,
      status: 'active' as const,
    };
    expect(
      conflictingUseRight([grant], {
        asset: { kind: 'equipment', id: 'firm-1' },
        from: 150,
        to: 250,
      })?.grantId,
    ).toBe('g1');
    expect(
      conflictingUseRight([grant], {
        asset: { kind: 'equipment', id: 'firm-1' },
        from: 200,
        to: 300,
      }),
    ).toBeUndefined();
    expect(activeUseRightFor([grant], { actorId: 'jia', at: 150 })?.grantId).toBe('g1');
    expect(activeUseRightFor([grant], { actorId: 'jia', at: 200 })).toBeUndefined();
    expect(activeUseRightFor([grant], { actorId: 'bing', at: 150 })).toBeUndefined();
    const recurring = {
      ...grant,
      grantId: 'g2',
      from: 0,
      to: 10 * 86_400_000,
      recurrence: {
        kind: 'recurring' as const,
        startMinuteOfDay: 540,
        endMinuteOfDay: 1080,
        daysOfWeek: [1, 2, 3, 4, 5],
      },
    };
    // Day 1 (Monday) at 10:00 is covered; same weekday at 20:00 is not.
    expect(useRightCoversInstant(recurring, 86_400_000 + 10 * 3_600_000)).toBe(true);
    expect(useRightCoversInstant(recurring, 86_400_000 + 20 * 3_600_000)).toBe(false);
    expect(
      conflictingUseRight([recurring], {
        asset: { kind: 'equipment', id: 'firm-1' },
        from: 86_400_000 + 12 * 3_600_000,
        to: 86_400_000 + 13 * 3_600_000,
        recurrence: {
          kind: 'recurring',
          startMinuteOfDay: 720,
          endMinuteOfDay: 840,
          daysOfWeek: [1],
        },
      })?.grantId,
    ).toBe('g2');
  });
});
