import { describe, expect, test } from 'vitest';
import {
  assertServiceEffect,
  assertServiceOffer,
  assertServiceOrder,
  assertStandingServiceConsent,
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
  test('the five service effects share one envelope and validate structurally', () => {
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
        kind: 'catering',
        service: 'restaurant',
        activityId: 'A1',
        from: 10,
        to: 20,
      }),
    ).not.toThrow();
    expect(() =>
      assertServiceEffect({
        kind: 'catering',
        service: 'restaurant',
        activityId: '',
        from: 10,
        to: 20,
      }),
    ).toThrow(/invalid-service-effect:activity/u);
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

  test('standing consent validates per-hour pricing, capacity and max limits', () => {
    const useRight = {
      kind: 'use-right',
      asset: { kind: 'space', id: 'teahouse' },
      from: 0,
      to: 1_000_000,
      capacityUnits: 4,
    } as const;
    const valid = {
      version: 'standing-consent-v1',
      pricing: 'per-hour',
      unitPriceCents: 1_200,
      capacity: 4,
      maxHours: 8,
    } as const;
    expect(() => assertStandingServiceConsent(valid, useRight)).not.toThrow();
    expect(() =>
      assertStandingServiceConsent(valid, {
        kind: 'knowledge-access',
        artifact: { kind: 'artifact', id: 'a1' },
        mode: 'class',
      }),
    ).toThrow(/per-hour-needs-use-right/u);
    expect(() => assertStandingServiceConsent({ ...valid, capacity: 0 }, useRight)).toThrow(
      /capacity/u,
    );
    expect(() => assertStandingServiceConsent({ ...valid, maxHours: 0 }, useRight)).toThrow(
      /max-hours/u,
    );
    expect(() => assertStandingServiceConsent({ ...valid, unitPriceCents: 0 }, useRight)).toThrow(
      /price/u,
    );
    expect(() =>
      assertServiceOffer({
        version: 'service-orders-v1',
        offerId: 'offer-standing-invalid',
        providerId: 'bing',
        effect: useRight,
        priceCents: 1_200,
        active: true,
        createdAt: 5,
        standingConsent: { ...valid, pricing: 'per-order', maxUnits: 0 },
      }),
    ).toThrow(/max-units/u);
  });

  test('capacity slots share one pool while exclusive grants still conflict', async () => {
    const { conflictingUseRight, nextUseRightCapacitySlot, assertServiceUseRightGrant } =
      await import('./decision');
    const asset = { kind: 'space' as const, id: 'teahouse' };
    const base = {
      orderId: 'so-1',
      asset,
      customerId: 'jia',
      providerId: 'bing',
      from: 100,
      to: 200,
      grantedAt: 100,
      status: 'active' as const,
    };
    const first = { ...base, grantId: 'g1', capacitySlot: 1, capacityTotal: 2 };
    expect(() => assertServiceUseRightGrant(first)).not.toThrow();
    expect(() =>
      assertServiceUseRightGrant({ ...base, grantId: 'g-bad', capacitySlot: 1 }),
    ).toThrow(/capacity-pair/u);
    expect(() =>
      assertServiceUseRightGrant({ ...base, grantId: 'g-bad', capacitySlot: 3, capacityTotal: 2 }),
    ).toThrow(/capacity-slot/u);
    expect(nextUseRightCapacitySlot([first], { asset, from: 150, to: 250, capacity: 2 })).toEqual({
      ok: true,
      slot: 2,
    });
    const second = { ...base, grantId: 'g2', capacitySlot: 2, capacityTotal: 2, customerId: 'yi' };
    expect(
      nextUseRightCapacitySlot([first, second], { asset, from: 150, to: 250, capacity: 2 }),
    ).toEqual({ ok: false, reason: 'service:capacity-full' });
    expect(nextUseRightCapacitySlot([first], { asset, from: 150, to: 250, capacity: 3 })).toEqual({
      ok: false,
      reason: 'service:use-right-conflict:g1',
    });
    expect(
      nextUseRightCapacitySlot([{ ...base, grantId: 'exclusive' }], {
        asset,
        from: 150,
        to: 250,
        capacity: 2,
      }),
    ).toEqual({ ok: false, reason: 'service:use-right-conflict:exclusive' });
    expect(
      conflictingUseRight([first], {
        asset,
        from: 150,
        to: 250,
        capacitySlot: 2,
        capacityTotal: 2,
      }),
    ).toBeUndefined();
    expect(
      conflictingUseRight([first], {
        asset,
        from: 150,
        to: 250,
        capacitySlot: 1,
        capacityTotal: 2,
      })?.grantId,
    ).toBe('g1');
    expect(conflictingUseRight([first, second], { asset, from: 150, to: 250 })?.grantId).toBe('g1');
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
