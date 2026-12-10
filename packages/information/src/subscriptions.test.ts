import { describe, expect, test } from 'vitest';
import { canReadAgreedCounterparty, decideSubscription } from './subscriptions';

const DAY = 86_400_000;

describe('subscriptions-v1 (agreed-counterparty visibility)', () => {
  test('a subscription is whole periods inside the bounds, paid when it opens', () => {
    const opened = decideSubscription({
      subscriptionId: 's1',
      publisherId: 'p',
      subscriberId: 'r',
      feePerPeriod: 5,
      periodMs: DAY,
      periods: 3,
      at: 100,
      bounds: { minimumPeriodMs: DAY, maximumPeriodMs: 365 * DAY },
      subscriberBalance: 20,
    });
    expect(opened).toMatchObject({ accepted: true, totalFee: 15 });
    expect(
      decideSubscription({
        subscriptionId: 's2',
        publisherId: 'p',
        subscriberId: 'p',
        feePerPeriod: 5,
        periodMs: DAY,
        periods: 1,
        at: 0,
        bounds: { minimumPeriodMs: DAY, maximumPeriodMs: 365 * DAY },
        subscriberBalance: 20,
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid-subscription:self' });
    if (!opened.accepted) throw new Error('expected');
    const records = [{ terms: opened.terms }];
    const can = (readerId: string, at: number, list = records) =>
      canReadAgreedCounterparty({ authorId: 'p', readerId, at, subscriptions: list });
    expect(can('r', 100 + DAY)).toBe(true);
    expect(can('r', 100 + 3 * DAY)).toBe(false);
    expect(can('x', 100 + DAY)).toBe(false);
    expect(can('p', 0)).toBe(true);
    expect(can('r', 100 + DAY, [{ terms: opened.terms, endedAt: 100 + DAY / 2 } as never])).toBe(
      false,
    );
  });
});
