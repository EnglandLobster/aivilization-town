/** market-street-v1: an offer may name the place it is sold at and be served there. */
export const MARKET_STREET_POLICY = { version: 'market-street-v1' } as const;
export type MarketStreetPolicy = typeof MARKET_STREET_POLICY;

export type MarketStreetState = {
  readonly policy: MarketStreetPolicy;
  /** Active offers in the order they were published, so a catalog read is newest first. */
  readonly listed: readonly string[];
  /** Active offers per seller, oldest first. */
  readonly sellerOffers: Readonly<Record<string, readonly string[]>>;
};
export const emptyMarketStreet = (policy: MarketStreetPolicy): MarketStreetState => ({
  policy,
  listed: [],
  sellerOffers: {},
});
/** Keeps the active-offer indexes in step with one offer change. */
export function indexMarketOffer(
  m: MarketStreetState,
  offer: { id: string; sellerId: string; active: boolean },
  wasActive: boolean,
): MarketStreetState {
  if (offer.active === wasActive) return m;
  const own = m.sellerOffers[offer.sellerId] ?? [];
  return offer.active
    ? {
        ...m,
        listed: [...m.listed, offer.id],
        sellerOffers: { ...m.sellerOffers, [offer.sellerId]: [...own, offer.id] },
      }
    : {
        ...m,
        listed: m.listed.filter((id) => id !== offer.id),
        sellerOffers: { ...m.sellerOffers, [offer.sellerId]: own.filter((id) => id !== offer.id) },
      };
}
