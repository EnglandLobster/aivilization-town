import {
  getSpotPrice,
  outsideQuote,
  quoteExternalTrade,
  type AmmPool,
} from '@aivilization/economy';
import { townExternalTradeAnchors } from '@aivilization/world';
import { yuanText } from '../units/humanUnits';
import {
  outsidePortDisplayQuote,
  outsidePortSeedOf,
  outsidePortTermsOf,
} from '../outsidePortCommands';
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
  const trader = c.state.world.outsideTrader;
  const policy = c.state.world.townSafeguards?.policy.externalTrade ?? c.policies.externalTrade;
  if (policy === undefined) {
    const q =
      trader === undefined ? { ask: spotPrice, bid: spotPrice } : outsideQuote(pool, trader.policy);
    const unit = direction === 'import' ? q.ask : q.bid;
    return { unitPrice: unit, total: Math.round(unit * quantity) };
  }
  const balanceBefore = c.state.world.externalTrade?.balancesByCommodity[pool.commodity] ?? 0;
  const anchors =
    policy.referenceAnchor !== undefined
      ? townExternalTradeAnchors(c.state.world, pool.commodity, c.state.world.clock.now)
      : {};
  try {
    const quote = quoteExternalTrade({
      direction,
      policy,
      spotPrice,
      quantity,
      netExportBalance: balanceBefore,
      ...(trader === undefined ? {} : { spreadRatio: trader.policy.halfSpread }),
      ...anchors,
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

/** How many units the port still sells today; undefined where it has no daily limit. */
export function outsideLeftToday(c: QueryContext, commodity: string): number | undefined {
  const terms = outsidePortTermsOf(c.manifest);
  return terms === undefined
    ? undefined
    : outsidePortDisplayQuote({
        terms,
        seed: outsidePortSeedOf(c.manifest),
        state: c.state,
        commodity,
        direction: 'import',
      })?.remaining;
}

function outsideUnitCents(
  c: QueryContext,
  commodity: string,
  direction: 'import' | 'export',
): number | undefined {
  const terms = outsidePortTermsOf(c.manifest);
  const pool = outsidePoolForCommodity(c, commodity);
  const unit =
    terms !== undefined
      ? outsidePortDisplayQuote({
          terms,
          seed: outsidePortSeedOf(c.manifest),
          state: c.state,
          commodity,
          direction,
        })?.unitPrice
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
      (o.shelf ?? 0) > 0 &&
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

/**
 * A recipe/construction basket's material cost in two factual columns: the sum of local lowest
 * counter prices and the sum of outside landed import prices. Missing quotes are named, never
 * estimated; no supplier is recommended.
 */
export function materialCostFacts(
  c: QueryContext,
  materials: Readonly<Record<string, number>>,
  options: { readonly asEnterpriseId?: string; readonly compact?: boolean } = {},
): string {
  const entries = Object.entries(materials).filter(([, qty]) => qty > 0);
  if (entries.length === 0) return '本地最低价 无 / 外地落地价 无';
  let localTotal = 0;
  let outsideTotal = 0;
  const localMissing: string[] = [];
  const outsideMissing: string[] = [];
  for (const [good, qty] of entries) {
    const local = localLowestCounterPriceCents(c, good, options);
    if (local === undefined) localMissing.push(good);
    else localTotal += qty * local;
    const outside = outsideAskCents(c, good);
    if (outside === undefined) outsideMissing.push(good);
    else outsideTotal += qty * outside;
  }
  const column = (label: string, total: number, missing: readonly string[]) =>
    missing.length === entries.length
      ? options.compact
        ? `${label} 缺 ${missing.length} 种`
        : `${label} 无报价（缺 ${missing.join('、')}）`
      : missing.length > 0
        ? options.compact
          ? `${label} 约 ${yuanText(Math.round(total))}（缺 ${missing.length} 种）`
          : `${label} 约 ${yuanText(Math.round(total))}（缺 ${missing.join('、')} 报价）`
        : `${label} 约 ${yuanText(Math.round(total))}`;
  return options.compact
    ? `${column('本地', localTotal, localMissing)} / ${column('外地', outsideTotal, outsideMissing)}`
    : `${column('本地最低价', localTotal, localMissing)} / ${column('外地落地价', outsideTotal, outsideMissing)}`;
}
