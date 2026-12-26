import { describe, expect, test } from 'vitest';
import {
  assertServiceUseRightGrant,
  conflictingUseRight,
  useRightIsLive,
  type ServiceUseRightGrant,
} from './index';

const right = (over: Partial<ServiceUseRightGrant> = {}): ServiceUseRightGrant => ({
  grantId: 'let-1',
  agreementId: 'A1',
  asset: { kind: 'space', id: 'home-1' },
  customerId: 'tenant',
  providerId: 'landlord',
  from: 100,
  to: 200,
  priceCents: 5_000,
  grantedAt: 50,
  status: 'active',
  ...over,
});

describe('the right to use a place', () => {
  test('a whole place is let to one at a time; beds stand beside each other', () => {
    const whole = right();
    expect(conflictingUseRight([whole], right({ from: 150, to: 250 }))?.grantId).toBe('let-1');
    expect(conflictingUseRight([whole], right({ from: 200, to: 250 }))).toBeUndefined();
    const bed = right({ capacityUnits: 1 });
    expect(conflictingUseRight([bed], right({ capacityUnits: 2 }))).toBeUndefined();
    expect(conflictingUseRight([bed], right())?.grantId).toBe('let-1');
    expect(conflictingUseRight([right({ status: 'expired' })], right())).toBeUndefined();
  });

  test('who has a place may let beds in it on, and keep the place while they are let', () => {
    const inn = right({ grantId: 'inn', customerId: 'innkeeper', providerId: 'town' });
    const guest = right({ customerId: 'guest', providerId: 'innkeeper', capacityUnits: 1 });
    expect(conflictingUseRight([inn], guest)).toBeUndefined();
    expect(conflictingUseRight([guest], inn)).toBeUndefined();
    expect(conflictingUseRight([inn], { ...guest, providerId: 'somebody' })?.grantId).toBe('inn');
  });

  test('it is in force inside its time and while it stands', () => {
    expect(useRightIsLive(right(), 100)).toBe(true);
    expect(useRightIsLive(right(), 200)).toBe(false);
    expect(useRightIsLive(right({ status: 'expired' }), 150)).toBe(false);
  });

  test('a malformed one is refused', () => {
    expect(() => assertServiceUseRightGrant(right())).not.toThrow();
    for (const [bad, detail] of [
      [{ to: 100 }, 'window'],
      [{ priceCents: -1 }, 'price'],
      [{ capacityUnits: 0 }, 'beds'],
      [{ agreementId: '' }, 'id'],
    ] as const)
      expect(() => assertServiceUseRightGrant(right(bad))).toThrow(
        `invalid-service-use-right:${detail}`,
      );
  });
});
