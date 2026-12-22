/**
 * `bundles-v1`: freely composed goods bundles and prepaid use-cards (commercial-freedom primitive,
 * merged into W2b block 2).
 *
 * A shop may combine any goods the town already has with any free-text service into one offer. The
 * goods are checked against the seller's real inventory at the moment of sale and deducted from it;
 * money moves as a balanced transfer. A prepaid card is sold for real circulating money and later
 * redeemed by use: the seller carries the unredeemed remainder as a real liability, a redemption
 * can never exceed the card, a redemption id can never be spent twice, and a refund or expiry
 * settles the remainder without creating money.
 *
 * Pure decisions only; the commerce package owns the invariants.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  createMoneyTransfer,
  economicAccount,
  floorCents,
  type AccountingTransaction,
} from '@aivilization/economy';

export const BUNDLES_VERSION = 'bundles-v1' as const;
export type BundlesVersion = typeof BUNDLES_VERSION;

export type BundleParty = { readonly kind: 'agent' | 'enterprise'; readonly id: string };

export type BundleItem = { readonly commodity: string; readonly quantity: number };

export type Bundle = {
  readonly version: typeof BUNDLES_VERSION;
  readonly bundleId: string;
  readonly sellerId: string;
  readonly sellerAccount?: BundleParty;
  readonly items: readonly BundleItem[];
  /** Free text: a service description with no catalogue check. It may be empty for goods only. */
  readonly serviceText: string;
  readonly price: number;
  readonly at: number;
  readonly active: boolean;
};

export type PrepaidCardStatus = 'active' | 'exhausted' | 'refunded' | 'expired';

export type PrepaidCard = {
  readonly version: typeof BUNDLES_VERSION;
  readonly cardId: string;
  readonly sellerId: string;
  readonly buyerId: string;
  readonly sellerAccount?: BundleParty;
  readonly totalUses: number;
  readonly remainingUses: number;
  readonly price: number;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly status: PrepaidCardStatus;
};

export type CardRedemption = {
  readonly redemptionId: string;
  readonly cardId: string;
  readonly uses: number;
  readonly at: number;
};

export type BundleState = {
  readonly bundles: Readonly<Record<string, Bundle>>;
  readonly cards: Readonly<Record<string, PrepaidCard>>;
  readonly redemptions: Readonly<Record<string, readonly CardRedemption[]>>;
};

export const EMPTY_BUNDLE_STATE: BundleState = { bundles: {}, cards: {}, redemptions: {} };

export type BundleDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: RefusalReason };

const accepted = <T>(value: T): BundleDecision<T> => ({ accepted: true, value });
const refused = <T>(reason: RefusalReason): BundleDecision<T> => ({ accepted: false, reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function accountOf(party: BundleParty): ReturnType<typeof economicAccount> {
  return economicAccount(party.kind === 'agent' ? 'agent' : 'enterprise', party.id);
}

function transfer(input: {
  readonly transactionId: string;
  readonly reason: string;
  readonly from: BundleParty;
  readonly to: BundleParty;
  readonly amount: number;
}): AccountingTransaction {
  return createMoneyTransfer({
    transactionId: input.transactionId,
    reason: input.reason,
    from: accountOf(input.from),
    to: accountOf(input.to),
    amount: input.amount,
  });
}

export function assertBundle(bundle: Bundle): void {
  if (bundle.version !== BUNDLES_VERSION) throw new Error('invalid-bundle:version');
  if (!isName(bundle.bundleId) || !isName(bundle.sellerId)) throw new Error('invalid-bundle:id');
  if (!isAmount(bundle.price) || bundle.price <= 0) throw new Error('invalid-bundle:price');
  if (!isTime(bundle.at)) throw new Error('invalid-bundle:at');
  if (typeof bundle.serviceText !== 'string') throw new Error('invalid-bundle:service');
  if (bundle.items.length === 0) throw new Error('invalid-bundle:items');
  const seen = new Set<string>();
  for (const item of bundle.items) {
    if (!isName(item.commodity) || !isAmount(item.quantity) || item.quantity <= 0)
      throw new Error('invalid-bundle:item');
    if (seen.has(item.commodity)) throw new Error('invalid-bundle:duplicate-item');
    seen.add(item.commodity);
  }
  if (bundle.sellerAccount !== undefined) {
    if (!isName(bundle.sellerAccount.id)) throw new Error('invalid-bundle:seller-account');
  }
}

export function assertPrepaidCard(card: PrepaidCard): void {
  if (card.version !== BUNDLES_VERSION) throw new Error('invalid-card:version');
  if (!isName(card.cardId) || !isName(card.sellerId) || !isName(card.buyerId))
    throw new Error('invalid-card:id');
  if (!Number.isSafeInteger(card.totalUses) || card.totalUses < 1)
    throw new Error('invalid-card:total-uses');
  if (
    !Number.isSafeInteger(card.remainingUses) ||
    card.remainingUses < 0 ||
    card.remainingUses > card.totalUses
  )
    throw new Error('invalid-card:remaining');
  if (!isAmount(card.price) || card.price <= 0) throw new Error('invalid-card:price');
  if (!isTime(card.issuedAt) || !isTime(card.expiresAt) || card.expiresAt <= card.issuedAt)
    throw new Error('invalid-card:expiry');
  if (!['active', 'exhausted', 'refunded', 'expired'].includes(card.status))
    throw new Error('invalid-card:status');
  if (card.sellerAccount !== undefined && !isName(card.sellerAccount.id))
    throw new Error('invalid-card:seller-account');
}

/** Register one bundle offer; nothing is reserved until a sale. */
export function publishBundle(state: BundleState, bundle: Bundle): BundleDecision<BundleState> {
  try {
    assertBundle(bundle);
  } catch (error) {
    return refused(error instanceof Error ? error.message : 'invalid-bundle');
  }
  if (state.bundles[bundle.bundleId] !== undefined) return refused('duplicate-bundle');
  return accepted({ ...state, bundles: { ...state.bundles, [bundle.bundleId]: bundle } });
}

/**
 * Sell one bundle. Every good is checked against the seller's committed inventory and deducted;
 * money is one balanced buyer-to-seller transfer. The service text is carried, never priced by the
 * code beyond the bundle's single stated price.
 */
export function sellBundle(input: {
  readonly state: BundleState;
  readonly bundleId: string;
  readonly buyerId: string;
  readonly quantity: number;
  readonly sellerInventory: Readonly<Record<string, number>>;
  readonly transactionId: string;
  readonly at: number;
}): BundleDecision<{
  readonly transaction: AccountingTransaction;
  readonly stockDeductions: readonly BundleItem[];
  readonly serviceText: string;
  readonly totalPrice: number;
}> {
  const bundle = input.state.bundles[input.bundleId];
  if (bundle === undefined || !bundle.active) return refused('unknown-bundle');
  if (!isName(input.buyerId)) return refused('invalid-buyer');
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1)
    return refused('invalid-quantity');
  if (input.buyerId === bundle.sellerId) return refused(refusal('seller-cannot-buy-own-bundle'));
  if (!isTime(input.at)) return refused('invalid-at');
  const deductions: BundleItem[] = [];
  for (const item of bundle.items) {
    const wanted = item.quantity * input.quantity;
    if ((input.sellerInventory[item.commodity] ?? 0) < wanted)
      return refused(refusal('stock-short', { commodity: item.commodity }));
    deductions.push({ commodity: item.commodity, quantity: wanted });
  }
  const seller: BundleParty = bundle.sellerAccount ?? { kind: 'agent', id: bundle.sellerId };
  const totalPrice = bundle.price * input.quantity;
  const transaction = transfer({
    transactionId: input.transactionId,
    reason: 'bundle-sale',
    from: { kind: 'agent', id: input.buyerId },
    to: seller,
    amount: totalPrice,
  });
  return accepted({
    transaction,
    stockDeductions: deductions,
    serviceText: bundle.serviceText,
    totalPrice,
  });
}

/** Apply the deductions a sale decided; throws if the inventory moved under the decision. */
export function deductBundleStock(
  inventory: Readonly<Record<string, number>>,
  deductions: readonly BundleItem[],
): Readonly<Record<string, number>> {
  const next: Record<string, number> = { ...inventory };
  for (const item of deductions) {
    const current = next[item.commodity] ?? 0;
    if (current < item.quantity) throw new Error(`insufficient-stock:${item.commodity}`);
    const remaining = current - item.quantity;
    if (remaining === 0) delete next[item.commodity];
    else next[item.commodity] = remaining;
  }
  return next;
}

/**
 * Issue a prepaid card for real money. The buyer pays the full price up front; the remaining uses
 * are the seller's real liability and no money is created by the issuance.
 */
export function issuePrepaidCard(input: {
  readonly state: BundleState;
  readonly card: PrepaidCard;
  readonly transactionId: string;
}): BundleDecision<{ readonly state: BundleState; readonly transaction: AccountingTransaction }> {
  try {
    assertPrepaidCard(input.card);
  } catch (error) {
    return refused(error instanceof Error ? error.message : 'invalid-card');
  }
  const card = input.card;
  if (card.status !== 'active' || card.remainingUses !== card.totalUses)
    return refused('card-must-start-active-and-full');
  if (input.state.cards[card.cardId] !== undefined) return refused('duplicate-card');
  const seller: BundleParty = card.sellerAccount ?? { kind: 'agent', id: card.sellerId };
  if (seller.id === card.buyerId) return refused(refusal('seller-cannot-buy-own-card'));
  const transaction = transfer({
    transactionId: input.transactionId,
    reason: 'prepaid-card-issue',
    from: { kind: 'agent', id: card.buyerId },
    to: seller,
    amount: card.price,
  });
  return accepted({
    state: { ...input.state, cards: { ...input.state.cards, [card.cardId]: card } },
    transaction,
  });
}

/**
 * Redeem uses. A redemption after expiry, beyond the remainder, or with a reused redemption id is
 * refused; otherwise the remainder falls and the card exhausts at zero. No money moves.
 */
export function redeemPrepaidCard(input: {
  readonly state: BundleState;
  readonly cardId: string;
  readonly redemption: CardRedemption;
}): BundleDecision<{ readonly state: BundleState; readonly card: PrepaidCard }> {
  const card = input.state.cards[input.cardId];
  if (card === undefined) return refused('unknown-card');
  const redemption = input.redemption;
  if (redemption.cardId !== input.cardId) return refused('redemption-card-mismatch');
  if (!isName(redemption.redemptionId)) return refused('invalid-redemption-id');
  if (!isTime(redemption.at)) return refused('invalid-redemption-at');
  if (!Number.isSafeInteger(redemption.uses) || redemption.uses < 1)
    return refused('invalid-redemption-uses');
  if (card.status === 'refunded') return refused(refusal('card-refunded'));
  if (card.status === 'expired') return refused(refusal('card-expired'));
  if (redemption.at > card.expiresAt) return refused(refusal('card-expired'));
  if (redemption.uses > card.remainingUses) return refused(refusal('insufficient-uses'));
  const previous = input.state.redemptions[input.cardId] ?? [];
  if (previous.some((entry) => entry.redemptionId === redemption.redemptionId))
    return refused('redemption-replayed');
  const remainingUses = card.remainingUses - redemption.uses;
  const next: PrepaidCard = {
    ...card,
    remainingUses,
    status: remainingUses === 0 ? 'exhausted' : 'active',
  };
  return accepted({
    state: {
      ...input.state,
      cards: { ...input.state.cards, [input.cardId]: next },
      redemptions: {
        ...input.state.redemptions,
        [input.cardId]: [...previous, redemption],
      },
    },
    card: next,
  });
}

/**
 * The remaining value a refund or expiry settles, in whole cents (the unused uses' share, rounded
 * down: the seller never refunds more than was paid); it is not a score or a rating.
 */
export function remainingCardValue(card: PrepaidCard): number {
  if (card.totalUses === 0) return 0;
  return floorCents((card.price * card.remainingUses) / card.totalUses);
}

/** Refund the unused remainder to the buyer as a balanced seller-to-buyer transfer. */
export function refundPrepaidCard(input: {
  readonly state: BundleState;
  readonly cardId: string;
  readonly transactionId: string;
  readonly at: number;
}): BundleDecision<{
  readonly state: BundleState;
  readonly card: PrepaidCard;
  readonly transaction?: AccountingTransaction;
}> {
  const card = input.state.cards[input.cardId];
  if (card === undefined) return refused('unknown-card');
  if (card.status === 'refunded') return refused('already-refunded');
  if (card.status === 'expired') return refused(refusal('card-expired'));
  if (!isTime(input.at)) return refused('invalid-at');
  const amount = remainingCardValue(card);
  const seller: BundleParty = card.sellerAccount ?? { kind: 'agent', id: card.sellerId };
  const next: PrepaidCard = { ...card, remainingUses: 0, status: 'refunded' };
  const state = { ...input.state, cards: { ...input.state.cards, [card.cardId]: next } };
  if (amount === 0) return accepted({ state, card: next });
  return accepted({
    state,
    card: next,
    transaction: transfer({
      transactionId: input.transactionId,
      reason: 'prepaid-card-refund',
      from: seller,
      to: { kind: 'agent', id: card.buyerId },
      amount,
    }),
  });
}

/**
 * Expire a card after its date. The seller recognices the unredeemed remainder as revenue: the
 * money already moved at issuance, so expiry moves nothing and mints nothing.
 */
export function expirePrepaidCard(
  state: BundleState,
  cardId: string,
  at: number,
): BundleDecision<{
  readonly state: BundleState;
  readonly card: PrepaidCard;
  readonly recognisedRevenue: number;
}> {
  const card = state.cards[cardId];
  if (card === undefined) return refused('unknown-card');
  if (card.status !== 'active') return refused(`illegal-status:${card.status}`);
  if (!isTime(at) || at <= card.expiresAt) return refused('card-not-expired');
  const next: PrepaidCard = { ...card, status: 'expired' };
  return accepted({
    state: { ...state, cards: { ...state.cards, [cardId]: next } },
    card: next,
    recognisedRevenue: remainingCardValue(card),
  });
}

/** The seller's unredeemed liability across active cards. */
export function prepaidCardLiability(state: BundleState): number {
  return Object.values(state.cards)
    .filter((card) => card.status === 'active')
    .reduce((sum, card) => sum + remainingCardValue(card), 0);
}

/** Fold a committed redemption; a replay keeps the first use of each redemption id. */
export function applyCardRedemption(state: BundleState, redemption: CardRedemption): BundleState {
  const card = state.cards[redemption.cardId];
  if (card === undefined) return state;
  const previous = state.redemptions[redemption.cardId] ?? [];
  if (previous.some((entry) => entry.redemptionId === redemption.redemptionId)) return state;
  return {
    ...state,
    cards: {
      ...state.cards,
      [redemption.cardId]: {
        ...card,
        remainingUses: Math.max(0, card.remainingUses - redemption.uses),
      },
    },
    redemptions: { ...state.redemptions, [redemption.cardId]: [...previous, redemption] },
  };
}
