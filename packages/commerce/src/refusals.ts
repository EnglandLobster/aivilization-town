/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'cannot-buy-own-offer': null;
    'enterprise-not-yours-to-trade': null;
    'counter-withdraw-at-place': { readonly placeId: string };
    'card-expired': null;
    'card-refunded': null;
    'counter-buyer-must-be-at': { readonly placeId: string };
    'goods-already-handed-over': null;
    'only-the-seller-refunds': null;
    'order-is-over': null;
    'order-not-found': null;
    'insufficient-stock': null;
    'insufficient-uses': null;
    'invalid-deposit': null;
    'invalid-stay': null;
    'offer-unavailable-or-revised': null;
    'refund-above-paid': { readonly leftCents: number };
    'own-goods-at-place': { readonly placeId: string };
    'own-goods-short': { readonly held: number };
    'own-goods-without-price': null;
    'not-face-to-face': null;
    'premises-not-held': null;
    'premises-too-small': null;
    'seat-already-sold': null;
    'already-in-session': { readonly until: number };
    'seller-cannot-buy-own-bundle': null;
    'seller-cannot-buy-own-card': null;
    'seller-paid-required': null;
    'served-on-site-at': { readonly placeId: string };
    'shipped-order-requires-parcel': null;
    'stay-too-long': null;
    'stock-short': { readonly commodity: string };
    'trade:commodity-unweighable': null;
    'trade:counter-empty': null;
    /** Fewer are on the counter than asked for. */
    'trade:counter-short': { readonly left: number };
    'trade:over-capacity': null;
    'trade:price-went-up': null;
    'trade:route-unknown': null;
    'venue-full': null;
    'wait-for-seller-delivery': null;
    'offer-not-yours': null;
    'payee-not-found': null;
    'payment-to-self': null;
    /** So many are left on it. */
    'counter-shelf-empty': { readonly left: number };
    'enterprise-closed': null;
    'unknown-commodity': null;
    'order-total-limit': null;
    'own-goods-not-an-owner': null;
    'pickup-point-only-for-shipped-offers': null;
    'only-the-seller-ships': null;
    'order-is-not-shipped-delivery': null;
    'order-holds-no-goods': null;
    'deposit-not-held': null;
    'deposit-authorization-required': null;
    'commerce-party-not-in-town': null;
    'seller-pending-required': null;
    'counter-required-for-shelf': null;
    'invalid-refund': null;
  }
}
