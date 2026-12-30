/**
 * How much of a good a firm keeps, and how much of it there is or will be: the one place that says
 * whether its people have anything left to make.
 *
 * The owner's number is the good's `targetStock`; one who gave none keeps what the counter holds.
 * Against it counts everything the firm has: its warehouse, its counter, and what anybody of its
 * people is making now. Two at the stove share one number. What the firm has signed to deliver is
 * made as well, though the owner keeps less.
 */
import { DEFAULT_KEPT_UNITS, type EnterpriseState } from '@aivilization/enterprise';
import {
  activeFactorySessions,
  factoryStateOf,
  type FactorySessionRecord,
} from './industryFactoryModel';
import { heldFor } from './entrusted';
import { enterprisePartyId } from './goodsAccounts';
import { goodsMadeBy, industryStateOf } from './industryProjection';
import { spokenFor } from './interTownWaiting';
import type { WorldProjection } from './projection';

type Goods = Readonly<Record<string, number>>;

/** Goods a firm has signed to deliver, and to whom. */
export type FirmOrder = {
  readonly commodity: string;
  readonly quantity: number;
  readonly buyerId: string;
  readonly dueAt: number;
};
/** By firm: everything it is to deliver next, under each of its deals. */
export type FirmOrders = Readonly<Record<string, readonly FirmOrder[]>>;

export const keptOf = (firm: EnterpriseState, good: string): number => {
  const sku = firm.operatingPolicy?.skus[good];
  return sku?.targetStock ?? sku?.targetShelf ?? DEFAULT_KEPT_UNITS;
};

/** What one run of work under way still brings. */
function stillToCome({ evaluation, handedOver = 0, source }: FactorySessionRecord): Goods {
  if (evaluation.kind === 'recipe') {
    const left = (evaluation.batches - handedOver) / evaluation.batches;
    return Object.fromEntries(
      Object.entries(evaluation.produced).map(([good, quantity]) => [good, quantity * left]),
    );
  }
  if (source.kind !== 'definition') return {};
  return Object.fromEntries(
    goodsMadeBy({
      definitionId: source.definitionId,
      label: source.displayName,
      method: source.method,
      evaluation: evaluation.evaluation,
    }).map(({ good, quantity }) => [good.goodId, quantity]),
  );
}

export type FirmStock = {
  readonly warehouse: number;
  readonly counter: number;
  /** What orders from other towns wait for at its counter: there or not, it is sold. */
  readonly spokenFor: number;
  /** What its people are making now. */
  readonly underWay: number;
};

export function firmStockOf(w: WorldProjection, firm: EnterpriseState, good: string): FirmStock {
  const { enterpriseId } = firm;
  const counters = Object.values(w.residentCommerce?.offers ?? {}).filter(
    (offer) =>
      offer.active &&
      offer.counter === true &&
      offer.commodity === good &&
      offer.sellerAccount?.kind === 'enterprise' &&
      offer.sellerAccount.id === enterpriseId,
  );
  const onTheLine = activeFactorySessions(factoryStateOf(w))
    .filter((session) => session.enterpriseId === enterpriseId && session.madeFor === undefined)
    .reduce((sum, session) => sum + (stillToCome(session)[good] ?? 0), 0);
  const byHand = Object.values(industryStateOf(w).makings ?? {})
    .filter((making) => making.ownerId === enterpriseId)
    .flatMap((making) => goodsMadeBy({ ...making, label: making.displayName }))
    .reduce((sum, one) => (one.good.goodId === good ? sum + one.quantity : sum), 0);
  return {
    warehouse: firm.inventory[good] ?? 0,
    counter: counters.reduce((sum, { shelf = 0 }) => sum + shelf, 0),
    spokenFor: counters.reduce((sum, { id }) => sum + spokenFor(w, id), 0),
    underWay: onTheLine + byHand,
  };
}

/** How many more batches bring the firm up to what its owner keeps, or has signed to deliver. */
export function batchesToKept(
  w: WorldProjection,
  firm: EnterpriseState,
  perBatch: Goods,
  orders: readonly FirmOrder[] = [],
): number {
  return Object.entries(perBatch).reduce((most, [good, units]) => {
    if (!(units > 0)) return most;
    const stock = firmStockOf(w, firm, good);
    const owed = orders.reduce(
      (sum, one) =>
        one.commodity === good ? sum + Math.max(0, one.quantity - madeFor(w, firm, one)) : sum,
      0,
    );
    const free = stock.warehouse + stock.counter - stock.spokenFor;
    const short = Math.max(keptOf(firm, good), owed) - free - stock.underWay;
    return Math.max(most, Math.ceil(short / units - 1e-9));
  }, 0);
}

/** What of an order is made already, or being made, of the buyer's own materials. */
export function madeFor(
  w: WorldProjection,
  { enterpriseId }: EnterpriseState,
  { commodity, buyerId }: Pick<FirmOrder, 'commodity' | 'buyerId'>,
): number {
  const made = heldFor(w, enterprisePartyId(enterpriseId), buyerId)[commodity]?.held ?? 0;
  return activeFactorySessions(factoryStateOf(w))
    .filter((one) => one.enterpriseId === enterpriseId && one.madeFor?.ownerId === buyerId)
    .reduce((sum, one) => sum + (stillToCome(one)[commodity] ?? 0), made);
}

/** Whether a firm's line, or any recipe of its trade, makes this good. */
export const makesInItsTrade = (w: WorldProjection, firm: EnterpriseState, good: string): boolean =>
  industryStateOf(w).goods[good]?.definitionId === (firm.productionRecipeId ?? '') ||
  (w.recipes ?? []).some(
    (recipe) =>
      recipe.industryTag === firm.industryTag &&
      Object.hasOwn(recipe.outputs, good) &&
      firm.industryTag !== undefined,
  );
