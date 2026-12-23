/**
 * How much of a good a firm keeps, and how much of it there is or will be: the one place that says
 * whether its people have anything left to make.
 *
 * The owner's number is the good's `targetStock`; one who gave none keeps what the counter holds.
 * Against it counts everything the firm has: its warehouse, its counter, and what anybody of its
 * people is making now. Two at the stove share one number.
 */
import { DEFAULT_KEPT_UNITS, type EnterpriseState } from '@aivilization/enterprise';
import {
  activeFactorySessions,
  factoryStateOf,
  type FactorySessionRecord,
} from './industryFactoryModel';
import { goodsMadeBy, industryStateOf } from './industryProjection';
import type { WorldProjection } from './projection';

type Goods = Readonly<Record<string, number>>;

export const keptOf = (firm: EnterpriseState, good: string): number => {
  const sku = firm.operatingPolicy?.skus[good];
  return sku?.targetStock ?? sku?.targetShelf ?? DEFAULT_KEPT_UNITS;
};

/** What one run of work under way still brings into the firm's stock. */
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
  /** What its people are making now. */
  readonly underWay: number;
};

export function firmStockOf(w: WorldProjection, firm: EnterpriseState, good: string): FirmStock {
  const { enterpriseId } = firm;
  const counter = Object.values(w.residentCommerce?.offers ?? {}).reduce(
    (sum, offer) =>
      offer.active &&
      offer.counter === true &&
      offer.commodity === good &&
      offer.sellerAccount?.kind === 'enterprise' &&
      offer.sellerAccount.id === enterpriseId
        ? sum + (offer.shelf ?? 0)
        : sum,
    0,
  );
  const onTheLine = activeFactorySessions(factoryStateOf(w))
    .filter((session) => session.enterpriseId === enterpriseId)
    .reduce((sum, session) => sum + (stillToCome(session)[good] ?? 0), 0);
  const byHand = Object.values(industryStateOf(w).makings ?? {})
    .filter((making) => making.ownerId === enterpriseId)
    .flatMap((making) => goodsMadeBy({ ...making, label: making.displayName }))
    .reduce((sum, one) => (one.good.goodId === good ? sum + one.quantity : sum), 0);
  return {
    warehouse: firm.inventory[good] ?? 0,
    counter,
    underWay: onTheLine + byHand,
  };
}

/** How many more batches bring the firm up to what its owner keeps; 0 when there is enough. */
export function batchesToKept(w: WorldProjection, firm: EnterpriseState, perBatch: Goods): number {
  return Object.entries(perBatch).reduce((most, [good, units]) => {
    if (!(units > 0)) return most;
    const { warehouse, counter, underWay } = firmStockOf(w, firm, good);
    const short = keptOf(firm, good) - warehouse - counter - underWay;
    return Math.max(most, Math.ceil(short / units - 1e-9));
  }, 0);
}

/** Whether a firm's line, or any recipe of its trade, makes this good. */
export const makesInItsTrade = (w: WorldProjection, firm: EnterpriseState, good: string): boolean =>
  industryStateOf(w).goods[good]?.definitionId === (firm.productionRecipeId ?? '') ||
  (w.materials?.process?.policy.recipes.recipes ?? []).some(
    (recipe) =>
      recipe.industryTag === firm.industryTag &&
      Object.hasOwn(recipe.outputs, good) &&
      firm.industryTag !== undefined,
  );
