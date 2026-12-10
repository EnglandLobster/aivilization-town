import { describe, expect, test } from 'vitest';
import {
  deductBundleStock,
  EMPTY_BUNDLE_STATE,
  expirePrepaidCard,
  issuePrepaidCard,
  prepaidCardLiability,
  publishBundle,
  redeemPrepaidCard,
  refundPrepaidCard,
  sellBundle,
  type Bundle,
  type PrepaidCard,
} from './bundles';

const bundle = (overrides: Partial<Bundle> = {}): Bundle => ({
  version: 'bundles-v1',
  bundleId: 'bundle-1',
  sellerId: 'r-seller',
  items: [
    { commodity: 'commodity-a', quantity: 2 },
    { commodity: 'commodity-b', quantity: 1 },
  ],
  serviceText: '任意自由文字服务',
  price: 30,
  at: 0,
  active: true,
  ...overrides,
});

const card = (overrides: Partial<PrepaidCard> = {}): PrepaidCard => ({
  version: 'bundles-v1',
  cardId: 'card-1',
  sellerId: 'r-seller',
  buyerId: 'r-buyer',
  totalUses: 4,
  remainingUses: 4,
  price: 40,
  issuedAt: 0,
  expiresAt: 1_000,
  status: 'active',
  ...overrides,
});

const balanced = (entries: readonly { amount: number }[]) =>
  entries.reduce((sum, entry) => sum + entry.amount, 0) === 0;

describe('bundles-v1 goods bundles', () => {
  test('goods come from real inventory and money is one balanced transfer', () => {
    const published = publishBundle(EMPTY_BUNDLE_STATE, bundle());
    if (!published.accepted) throw new Error(published.reason);
    const sale = sellBundle({
      state: published.value,
      bundleId: 'bundle-1',
      buyerId: 'r-buyer',
      quantity: 2,
      sellerInventory: { 'commodity-a': 5, 'commodity-b': 2 },
      transactionId: 'tx-1',
      at: 5,
    });
    if (!sale.accepted) throw new Error(sale.reason);
    expect(sale.value.stockDeductions).toEqual([
      { commodity: 'commodity-a', quantity: 4 },
      { commodity: 'commodity-b', quantity: 2 },
    ]);
    expect(sale.value.totalPrice).toBe(60);
    expect(balanced(sale.value.transaction.entries)).toBe(true);
    expect(
      deductBundleStock({ 'commodity-a': 5, 'commodity-b': 2 }, sale.value.stockDeductions),
    ).toEqual({ 'commodity-a': 1 });
  });

  test('a sale without the real stock is refused', () => {
    const published = publishBundle(EMPTY_BUNDLE_STATE, bundle());
    if (!published.accepted) throw new Error(published.reason);
    const sale = sellBundle({
      state: published.value,
      bundleId: 'bundle-1',
      buyerId: 'r-buyer',
      quantity: 1,
      sellerInventory: { 'commodity-a': 1, 'commodity-b': 1 },
      transactionId: 'tx-1',
      at: 5,
    });
    expect(sale).toEqual({ accepted: false, reason: 'insufficient-stock:commodity-a' });
  });
});

describe('bundles-v1 prepaid cards', () => {
  test('the buyer pays real money, redemptions never exceed the card and no double spend', () => {
    const issued = issuePrepaidCard({
      state: EMPTY_BUNDLE_STATE,
      card: card(),
      transactionId: 'tx-card',
    });
    if (!issued.accepted) throw new Error(issued.reason);
    expect(balanced(issued.value.transaction.entries)).toBe(true);
    expect(prepaidCardLiability(issued.value.state)).toBe(40);
    const first = redeemPrepaidCard({
      state: issued.value.state,
      cardId: 'card-1',
      redemption: { redemptionId: 'red-1', cardId: 'card-1', uses: 3, at: 10 },
    });
    if (!first.accepted) throw new Error(first.reason);
    expect(first.value.card.remainingUses).toBe(1);
    const over = redeemPrepaidCard({
      state: first.value.state,
      cardId: 'card-1',
      redemption: { redemptionId: 'red-2', cardId: 'card-1', uses: 2, at: 11 },
    });
    expect(over).toEqual({ accepted: false, reason: 'insufficient-uses' });
    const replay = redeemPrepaidCard({
      state: first.value.state,
      cardId: 'card-1',
      redemption: { redemptionId: 'red-1', cardId: 'card-1', uses: 1, at: 12 },
    });
    expect(replay).toEqual({ accepted: false, reason: 'redemption-replayed' });
  });

  test('a refund settles the remaining value and an expiry recognises it without minting money', () => {
    const issued = issuePrepaidCard({
      state: EMPTY_BUNDLE_STATE,
      card: card(),
      transactionId: 'tx-card',
    });
    if (!issued.accepted) throw new Error(issued.reason);
    const refund = refundPrepaidCard({
      state: issued.value.state,
      cardId: 'card-1',
      transactionId: 'tx-refund',
      at: 20,
    });
    if (!refund.accepted) throw new Error(refund.reason);
    expect(refund.value.transaction).toBeDefined();
    expect(balanced(refund.value.transaction?.entries ?? [])).toBe(true);
    expect(refund.value.card.status).toBe('refunded');
    expect(prepaidCardLiability(refund.value.state)).toBe(0);

    const second = issuePrepaidCard({
      state: EMPTY_BUNDLE_STATE,
      card: card({ cardId: 'card-2' }),
      transactionId: 'tx-card-2',
    });
    if (!second.accepted) throw new Error(second.reason);
    const before = expirePrepaidCard(second.value.state, 'card-2', 1_000);
    expect(before).toEqual({ accepted: false, reason: 'card-not-expired' });
    const expired = expirePrepaidCard(second.value.state, 'card-2', 1_001);
    if (!expired.accepted) throw new Error(expired.reason);
    expect(expired.value.recognisedRevenue).toBe(40);
    expect(expired.value.card.status).toBe('expired');
    expect(expired.value.state.cards['card-2']?.remainingUses).toBe(4);
  });
});
