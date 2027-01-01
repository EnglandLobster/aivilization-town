import { goodsOnSaleHere, onlineShippingFee } from '@aivilization/world';
import {
  getSpotPrice,
  portQuote as portQuoteOf,
  quoteExternalTrade,
  type AmmPool,
} from '@aivilization/economy';
import { outsidePortOf } from '../outside';
import type { QueryContext } from './queryContext';

/** The one pool the outside market app quotes for a commodity, if it trades it. */
export function outsidePoolForCommodity(c: QueryContext, commodity: string): AmmPool | undefined {
  return Object.values(c.state.world.marketPools)
    .sort(
      (a, b) =>
        a.commodity.localeCompare(b.commodity, 'zh') ||
        (a.regionId ?? '').localeCompare(b.regionId ?? '', 'en'),
    )
    .find((pool) => pool.commodity === commodity && getSpotPrice(pool) > 0);
}

/** Effective outside unit price in cents, matching the outside app's quote for one unit. */
export function portQuote(
  c: QueryContext,
  pool: AmmPool,
  direction: 'import' | 'export',
  quantity: number,
): { readonly unitPrice: number; readonly total: number } | undefined {
  const spotPrice = getSpotPrice(pool);
  if (!(spotPrice > 0)) return undefined;
  const policy = c.policies.externalTrade;
  if (policy === undefined) {
    const q = { ask: spotPrice, bid: spotPrice };
    const unit = direction === 'import' ? q.ask : q.bid;
    return { unitPrice: unit, total: Math.round(unit * quantity) };
  }
  try {
    const quote = quoteExternalTrade({
      direction,
      policy,
      spotPrice,
      quantity,
      netExportBalance: 0,
    });
    return { unitPrice: quote.unitPrice, total: quote.total };
  } catch {
    return undefined;
  }
}

/** What one unit costs from the outside now (cents), or undefined when it is not traded. */
export const outsideAskCents = (c: QueryContext, commodity: string): number | undefined =>
  outsideUnitCents(c, commodity, 'import');
/** What the outside pays for one unit now (cents), or undefined when it is not traded. */
export const outsideBidCents = (c: QueryContext, commodity: string): number | undefined =>
  outsideUnitCents(c, commodity, 'export');

/** What an order online comes to (cents): the goods, and their carriage by weight on top. */
export function onlineCost(
  c: QueryContext,
  commodity: string,
  quantity: number,
): { readonly goodsCents: number; readonly shippingCents: number } | undefined {
  const terms = c.manifest.townDefinition?.gen2?.onlineTrade;
  const good = outsidePortOf(c.state, c.manifest)?.terms.goods.find(
    (one) => one.commodity === commodity,
  );
  const unit = outsideAskCents(c, commodity);
  return terms === undefined || good === undefined || unit === undefined
    ? undefined
    : {
        goodsCents: Math.round(unit * quantity),
        shippingCents: onlineShippingFee(terms, good, quantity),
      };
}

/** How many units the port still sells today; undefined where it has no daily limit. */
export function outsideLeftToday(c: QueryContext, commodity: string): number | undefined {
  const port = outsidePortOf(c.state, c.manifest);
  return port === undefined
    ? undefined
    : portQuoteOf(port, commodity, 'import', c.state.world.clock.now)?.remaining;
}

function outsideUnitCents(
  c: QueryContext,
  commodity: string,
  direction: 'import' | 'export',
): number | undefined {
  const port = outsidePortOf(c.state, c.manifest);
  const pool = outsidePoolForCommodity(c, commodity);
  const unit =
    port !== undefined
      ? portQuoteOf(port, commodity, direction, c.state.world.clock.now)?.unitPrice
      : pool === undefined
        ? undefined
        : portQuote(c, pool, direction, 1)?.unitPrice;
  if (unit === undefined) return undefined;
  const cents = Math.round(unit);
  return cents > 0 ? cents : undefined;
}

/** Cheapest active local counter price per unit (cents), excluding the buyer's own/enterprise offers. */
export function localLowestCounterPriceCents(
  c: QueryContext,
  commodity: string,
  options: { readonly asEnterpriseId?: string } = {},
): number | undefined {
  const offers = Object.values(c.state.world.residentCommerce?.offers ?? {}).filter(
    (o) =>
      o.active &&
      o.counter === true &&
      o.commodity === commodity &&
      goodsOnSaleHere(c.state.world, o) > 0 &&
      o.placeId !== undefined &&
      o.sellerId !== c.actorId &&
      !(
        options.asEnterpriseId !== undefined &&
        o.sellerAccount?.kind === 'enterprise' &&
        o.sellerAccount.id === options.asEnterpriseId
      ) &&
      o.unitPrice > 0,
  );
  if (offers.length === 0) return undefined;
  return Math.min(...offers.map((o) => o.unitPrice));
}
