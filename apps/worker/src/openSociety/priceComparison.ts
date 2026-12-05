import type { WorldProjection } from '@aivilization/world';

/**
 * A read-only outside quote, injected so this view never depends on the trade path. Wave 2 wires
 * it to the world's `quoteOutsideTrade`; tests use a fake. Undefined: the outside does not trade
 * the good, or cannot take the trade.
 */
export type OutsideQuotePort = (
  commodity: string,
  side: 'buy' | 'sell',
  quantity: number,
) =>
  | {
      readonly unitPrice: number;
      readonly total: number;
      readonly fee: number;
      readonly corrective: boolean;
    }
  | undefined;

export type PriceComparisonRow = {
  readonly source: 'outside' | 'offer';
  readonly sellerKind: 'outside' | 'resident' | 'enterprise';
  /** A resident's id or an enterprise's id. */
  readonly sellerId?: string;
  readonly offerId?: string;
  readonly offerRevision?: number;
  /** The resident's view: `buy` is "I buy", `sell` is "I sell to them". */
  readonly side: 'buy' | 'sell';
  readonly commodity: string;
  readonly quantity: number;
  /** What one unit costs (or pays) the resident, after any outside directional fee. */
  readonly unitPrice: number;
  readonly total: number;
  readonly delivery: 'outside-market' | 'counter' | 'in-person' | 'shipped' | 'remote';
  /** Counter or in-person: the place; outside: the outside market's place when known. */
  readonly place?: string;
  /** Counter: the shelf; other offers: the offer's per-order limit. */
  readonly available?: number;
  readonly mine?: true;
  /** When the offer was published. */
  readonly at?: number;
};

export type ComparePricesInput = {
  readonly world: WorldProjection;
  readonly actorId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly outsideQuote: OutsideQuotePort;
  /** 1..50 offer rows per page. */
  readonly limit: number;
  /** Opaque: `${at}:${offerId}` of the last offer row already read. */
  readonly cursor?: string;
};

/**
 * A single, ordered list of what `quantity` of one good would cost this resident now: the outside's
 * two rows first (buy, then sell), then every active goods offer, newest first and by id within the
 * same instant. Code does not rank, score, recommend or call anything best, and never orders by
 * price (SOCIETY_ARCHITECTURE.md §5). Offers of enterprises that are not operational are left out
 * because they cannot be ordered; a counter with an empty shelf is still listed with
 * `available: 0`. Read-only and pure.
 */
export function comparePrices(input: ComparePricesInput): {
  readonly rows: readonly PriceComparisonRow[];
  readonly nextCursor?: string;
} {
  const { world, actorId, commodity, quantity, outsideQuote, limit } = input;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50)
    throw new Error('invalid-price-comparison-limit');
  if (!Number.isFinite(quantity) || quantity <= 0)
    throw new Error('invalid-price-comparison-quantity');
  const outside: PriceComparisonRow[] = [];
  for (const side of ['buy', 'sell'] as const) {
    const quote = outsideQuote(commodity, side, quantity);
    if (!quote) continue;
    outside.push({
      source: 'outside',
      sellerKind: 'outside',
      side,
      commodity,
      quantity,
      unitPrice: quote.unitPrice,
      total: quote.total,
      delivery: 'outside-market',
    });
  }
  const offers = Object.values(world.residentCommerce?.offers ?? {})
    .filter((o) => o.active && o.kind === 'goods' && o.commodity === commodity)
    .filter((o) => {
      if (!o.sellerAccount) return true;
      const enterprise = world.enterprises[o.sellerAccount.id];
      return (
        enterprise !== undefined &&
        (enterprise.status === 'active' || enterprise.status === 'insolvent')
      );
    })
    .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const cursor = parseCursor(input.cursor);
  const after = cursor
    ? offers.filter((o) => o.at < cursor.at || (o.at === cursor.at && o.id > cursor.id))
    : offers;
  const page = after.slice(0, limit);
  const rows: PriceComparisonRow[] = [
    ...outside,
    ...page.map((o): PriceComparisonRow => {
      const available = o.counter === true ? (o.shelf ?? 0) : o.maxQuantity;
      const offerQuantity = Math.min(quantity, available);
      const sellerKind = o.sellerAccount ? 'enterprise' : 'resident';
      const sellerId = o.sellerAccount ? o.sellerAccount.id : o.sellerId;
      const delivery =
        o.counter === true
          ? 'counter'
          : o.servedOnSite === true
            ? 'in-person'
            : o.deliveryMode === 'shipped'
              ? 'shipped'
              : o.deliveryMode === 'remote'
                ? 'remote'
                : 'in-person';
      const mine =
        o.sellerId === actorId ||
        (o.sellerAccount !== undefined &&
          world.enterprises[o.sellerAccount.id]?.ownerAgentId === actorId);
      return {
        source: 'offer',
        sellerKind,
        sellerId,
        offerId: o.id,
        offerRevision: o.revision,
        side: 'buy',
        commodity,
        quantity: offerQuantity,
        unitPrice: o.unitPrice,
        total: o.unitPrice * offerQuantity,
        delivery,
        ...(o.placeId === undefined ? {} : { place: o.placeId }),
        available,
        ...(mine ? { mine: true as const } : {}),
        at: o.at,
      };
    }),
  ];
  const last = page.at(-1);
  return {
    rows,
    ...(last && after.length > page.length ? { nextCursor: `${last.at}:${last.id}` } : {}),
  };
}

function parseCursor(cursor: string | undefined): { at: number; id: string } | undefined {
  if (cursor === undefined) return undefined;
  const index = cursor.indexOf(':');
  const at = Number(cursor.slice(0, index));
  const id = cursor.slice(index + 1);
  if (index < 1 || !Number.isSafeInteger(at) || at < 0 || id.length === 0)
    throw new Error('invalid-price-comparison-cursor');
  return { at, id };
}
