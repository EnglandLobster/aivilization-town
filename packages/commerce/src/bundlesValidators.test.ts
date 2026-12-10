/** Structural refusals of bundles and prepaid cards, and the card end states. */
import { describe, expect, test } from 'vitest';
import {
  assertBundle,
  assertPrepaidCard,
  EMPTY_BUNDLE_STATE,
  expirePrepaidCard,
  issuePrepaidCard,
  prepaidCardLiability,
  redeemPrepaidCard,
  refundPrepaidCard,
  remainingCardValue,
  type Bundle,
  type PrepaidCard,
} from './bundles';

const bundle: Bundle = {
  version: 'bundles-v1',
  bundleId: 'b',
  sellerId: 's',
  items: [{ commodity: 'rice', quantity: 1 }],
  serviceText: '',
  price: 10,
  at: 0,
  active: true,
};
const card: PrepaidCard = {
  version: 'bundles-v1',
  cardId: 'c',
  sellerId: 's',
  buyerId: 'u',
  totalUses: 4,
  remainingUses: 4,
  price: 40,
  issuedAt: 0,
  expiresAt: 100,
  status: 'active',
};

describe('bundle and card validators', () => {
  test('malformed bundles are refused with their reason', () => {
    const cases: readonly [Record<string, unknown>, string][] = [
      [{ version: 'x' }, 'version'],
      [{ bundleId: '' }, ':id'],
      [{ price: 0 }, 'price'],
      [{ at: -1 }, ':at'],
      [{ serviceText: 3 }, 'service'],
      [{ items: [] }, 'items'],
      [{ items: [{ commodity: 'rice', quantity: 0 }] }, ':item'],
      [{ items: [bundle.items[0], bundle.items[0]] }, 'duplicate-item'],
      [{ sellerAccount: { kind: 'enterprise', id: '' } }, 'seller-account'],
    ];
    for (const [change, reason] of cases)
      expect(() => assertBundle({ ...bundle, ...change })).toThrow(reason);
    expect(() => assertBundle(bundle)).not.toThrow();
  });

  test('malformed cards are refused with their reason', () => {
    const cases: readonly [Record<string, unknown>, string][] = [
      [{ version: 'x' }, 'version'],
      [{ buyerId: '' }, ':id'],
      [{ totalUses: 0 }, 'total-uses'],
      [{ remainingUses: 9 }, 'remaining'],
      [{ price: 0 }, 'price'],
      [{ expiresAt: 0 }, 'expiry'],
      [{ status: 'lost' }, 'status'],
      [{ sellerAccount: { kind: 'agent', id: '' } }, 'seller-account'],
    ];
    for (const [change, reason] of cases)
      expect(() => assertPrepaidCard({ ...card, ...change })).toThrow(reason);
  });

  test('issue, redeem, expire and refund keep the liability exact', () => {
    expect(
      issuePrepaidCard({
        state: EMPTY_BUNDLE_STATE,
        card: { ...card, remainingUses: 3 },
        transactionId: 't',
      }),
    ).toMatchObject({
      reason: 'card-must-start-active-and-full',
    });
    expect(
      issuePrepaidCard({
        state: EMPTY_BUNDLE_STATE,
        card: { ...card, buyerId: 's' },
        transactionId: 't',
      }),
    ).toMatchObject({ reason: 'seller-cannot-buy-own-card' });
    const issued = issuePrepaidCard({ state: EMPTY_BUNDLE_STATE, card, transactionId: 't' });
    if (!issued.accepted) throw new Error(issued.reason);
    let state = issued.value.state;
    expect(issuePrepaidCard({ state, card, transactionId: 't2' })).toMatchObject({
      reason: 'duplicate-card',
    });
    expect(prepaidCardLiability(state)).toBe(40);
    const redeem = (redemptionId: string, uses: number, at: number, cardId = 'c') =>
      redeemPrepaidCard({ state, cardId, redemption: { redemptionId, cardId, uses, at } });
    expect(redeem('r', 1, 0, 'none')).toMatchObject({ reason: 'unknown-card' });
    expect(redeem('', 1, 0)).toMatchObject({ reason: 'invalid-redemption-id' });
    expect(redeem('r', 1, -1)).toMatchObject({ reason: 'invalid-redemption-at' });
    expect(redeem('r', 0, 1)).toMatchObject({ reason: 'invalid-redemption-uses' });
    expect(redeem('r', 1, 999)).toMatchObject({ reason: 'card-expired' });
    expect(redeem('r', 9, 1)).toMatchObject({ reason: 'insufficient-uses' });
    const once = redeem('r', 1, 1);
    if (!once.accepted) throw new Error(once.reason);
    state = once.value.state;
    expect(redeem('r', 1, 2)).toMatchObject({ reason: 'redemption-replayed' });
    expect(remainingCardValue(state.cards['c']!)).toBe(30);
    expect(expirePrepaidCard(state, 'c', 50)).toMatchObject({ reason: 'card-not-expired' });
    expect(expirePrepaidCard(state, 'none', 500)).toMatchObject({ reason: 'unknown-card' });
    const expired = expirePrepaidCard(state, 'c', 500);
    if (!expired.accepted) throw new Error(expired.reason);
    expect(expired.value.recognisedRevenue).toBe(30);
    expect(
      refundPrepaidCard({ state: expired.value.state, cardId: 'c', transactionId: 'x', at: 501 }),
    ).toMatchObject({
      reason: 'card-expired',
    });
    expect(expirePrepaidCard(expired.value.state, 'c', 600)).toMatchObject({
      reason: 'illegal-status:expired',
    });
    const refunded = refundPrepaidCard({ state, cardId: 'c', transactionId: 'x', at: 3 });
    if (!refunded.accepted) throw new Error(refunded.reason);
    expect(
      refundPrepaidCard({ state: refunded.value.state, cardId: 'c', transactionId: 'y', at: 4 }),
    ).toMatchObject({
      reason: 'already-refunded',
    });
    expect(
      redeemPrepaidCard({
        state: refunded.value.state,
        cardId: 'c',
        redemption: { redemptionId: 'z', cardId: 'c', uses: 1, at: 5 },
      }),
    ).toMatchObject({ reason: 'card-refunded' });
    expect(refundPrepaidCard({ state, cardId: 'none', transactionId: 'x', at: 3 })).toMatchObject({
      reason: 'unknown-card',
    });
  });
});
